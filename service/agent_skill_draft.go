package service

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"
)

// AgentSkillDraftRequest 描述一次由 AI 生成 Skill 草稿的请求。
type AgentSkillDraftRequest struct {
	Prompt      string   `json:"prompt"`
	Records     []string `json:"records"`
	Model       string   `json:"model"`
	ChannelID   string   `json:"channelId"`
	ChannelMode string   `json:"channelMode"`
	Protocol    string   `json:"protocol"`
	BaseURL     string   `json:"baseUrl"`
	APIKey      string   `json:"apiKey"`
}

// AgentSkillDraftResponse 返回可直接保存的 Skill 草稿。
type AgentSkillDraftResponse struct {
	Name    string `json:"name"`
	Content string `json:"content"`
	Model   string `json:"model"`
}

const agentSkillDraftSystemPrompt = `你是 Agent Skill 编写助手。根据用户提供的创作需求或历史操作记录，输出一份可直接使用的 SKILL.md 内容。

要求：
1. 第一行必须是「# 技能名称」，名称控制在 12 字以内。
2. 正文使用 Markdown，包含：适用场景、输入、执行步骤、输出、注意事项。
3. 步骤要具体可执行，能复用到同类任务，不要写成对单次操作的流水账复述。
4. 不要输出代码块包裹整篇文档，不要输出解释性前言。`

// DraftAgentSkill 让模型根据需求或操作记录生成 Skill 草稿，不落库。
func DraftAgentSkill(ctx context.Context, request AgentSkillDraftRequest) (AgentSkillDraftResponse, error) {
	startedAt := time.Now()
	user, ok := UserFromContext(ctx)
	if !ok || user.ID == "" {
		return AgentSkillDraftResponse{}, safeMessageError{message: "请先登录"}
	}
	prompt := strings.TrimSpace(request.Prompt)
	records := normalizeAgentSkillRecords(request.Records)
	if prompt == "" && len(records) == 0 {
		return AgentSkillDraftResponse{}, safeMessageError{message: "请填写 Skill 需求，或先产生一些操作记录"}
	}

	modelName, err := workflowDraftModel(request.Model)
	if err != nil {
		return AgentSkillDraftResponse{}, err
	}
	if request.ChannelMode != "local" && !UserCanUseRemoteModelChannel(user) {
		return AgentSkillDraftResponse{}, safeMessageError{message: "当前账号未开放云端渠道"}
	}
	channel, err := workflowDraftChannel(WorkflowAgentDraftRequest{
		ChannelMode: request.ChannelMode,
		ChannelID:   request.ChannelID,
		BaseURL:     request.BaseURL,
		APIKey:      request.APIKey,
		Protocol:    request.Protocol,
	}, modelName)
	if err != nil {
		return AgentSkillDraftResponse{}, err
	}

	credits, _ := ModelCost(modelName)
	chargedCredits := request.ChannelMode != "local"
	if chargedCredits {
		if err := ConsumeUserCredits(user.ID, modelName, credits, "/agent-skills/draft"); err != nil {
			return AgentSkillDraftResponse{}, err
		}
	}
	refundCredits := func() {
		if chargedCredits {
			_ = RefundUserCredits(user.ID, modelName, credits, "/agent-skills/draft")
		}
	}
	logCall := func(status int, responseBody string, failure string) {
		SaveAICallLog(AICallLogInput{
			UserID:          user.ID,
			UserDisplayName: firstNonEmpty(user.DisplayName, user.Username),
			Endpoint:        "/agent-skills/draft",
			Billing:         channel.Billing,
			Method:          http.MethodPost,
			Model:           modelName,
			ChannelID:       channel.ID,
			ChannelName:     channel.Name,
			Status:          status,
			DurationMs:      time.Since(startedAt).Milliseconds(),
			Credits:         credits,
			RequestBody:     agentSkillDraftUserMessage(prompt, records),
			ResponseBody:    responseBody,
			Error:           failure,
		})
	}

	messages := []map[string]any{
		{"role": "system", "content": agentSkillDraftSystemPrompt},
		{"role": "user", "content": agentSkillDraftUserMessage(prompt, records)},
	}
	body, _ := json.Marshal(map[string]any{"model": modelName, "messages": messages, "temperature": 0.3})
	upstreamPath := "/chat/completions"
	if IsGeminiChannel(channel) {
		body = GeminiMessagesRequestBody(modelName, messages)
		body, _ = StripGeminiModelField(body, "application/json")
		upstreamPath = GeminiModelActionPath(modelName, "generateContent")
	}

	httpRequest, err := http.NewRequest(http.MethodPost, BuildModelChannelURL(channel, upstreamPath), bytes.NewReader(body))
	if err != nil {
		refundCredits()
		return AgentSkillDraftResponse{}, err
	}
	SetModelChannelAuthHeader(httpRequest, channel)
	httpRequest.Header.Set("Content-Type", "application/json")

	client := &http.Client{Timeout: time.Duration(maxInt(channel.Timeout, 600)) * time.Second}
	response, err := client.Do(httpRequest)
	if err != nil {
		refundCredits()
		logCall(0, "", err.Error())
		return AgentSkillDraftResponse{}, err
	}
	defer response.Body.Close()

	responseBody, _ := io.ReadAll(response.Body)
	if response.StatusCode >= http.StatusBadRequest {
		refundCredits()
		logCall(response.StatusCode, string(responseBody), string(responseBody))
		return AgentSkillDraftResponse{}, readChannelError(string(responseBody), "Skill 生成请求失败")
	}

	content := extractChatMessage(string(responseBody))
	if IsGeminiChannel(channel) {
		content = GeminiResponseText(responseBody)
	}
	name, markdown := parseAgentSkillDraft(content)
	if markdown == "" {
		refundCredits()
		logCall(response.StatusCode, string(responseBody), "模型返回内容为空")
		return AgentSkillDraftResponse{}, safeMessageError{message: "模型没有返回可用的 Skill 内容，请换个模型或补充描述"}
	}
	if utf8.RuneCountInString(markdown) > maxAgentSkillContentLength {
		markdown = truncateRunes(markdown, maxAgentSkillContentLength)
	}
	logCall(response.StatusCode, string(responseBody), "")
	return AgentSkillDraftResponse{Name: name, Content: markdown, Model: modelName}, nil
}

func normalizeAgentSkillRecords(records []string) []string {
	result := make([]string, 0, len(records))
	for _, item := range records {
		text := strings.TrimSpace(item)
		if text == "" {
			continue
		}
		result = append(result, truncateRunes(text, 500))
		if len(result) >= 40 {
			break
		}
	}
	return result
}

func agentSkillDraftUserMessage(prompt string, records []string) string {
	var builder strings.Builder
	if prompt != "" {
		builder.WriteString("需求：\n")
		builder.WriteString(prompt)
		builder.WriteString("\n\n")
	}
	if len(records) > 0 {
		builder.WriteString("历史操作记录：\n")
		for _, record := range records {
			builder.WriteString("- ")
			builder.WriteString(record)
			builder.WriteString("\n")
		}
	}
	return strings.TrimSpace(builder.String())
}

// parseAgentSkillDraft 从模型输出中提取 Skill 名称和正文。
func parseAgentSkillDraft(content string) (string, string) {
	text := strings.TrimSpace(content)
	if text == "" {
		return "", ""
	}
	text = strings.TrimPrefix(text, "```markdown")
	text = strings.TrimPrefix(text, "```md")
	text = strings.TrimPrefix(text, "```")
	text = strings.TrimSuffix(strings.TrimSpace(text), "```")
	text = strings.TrimSpace(text)

	name := "AI 生成的 Skill"
	lines := strings.Split(text, "\n")
	for index, line := range lines {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "# ") {
			name = strings.TrimSpace(strings.TrimPrefix(trimmed, "# "))
			break
		}
		if trimmed != "" && index > 3 {
			break
		}
	}
	if utf8.RuneCountInString(name) > 40 {
		name = truncateRunes(name, 40)
	}
	return name, text
}

func truncateRunes(value string, limit int) string {
	runes := []rune(value)
	if len(runes) <= limit {
		return value
	}
	return string(runes[:limit])
}
