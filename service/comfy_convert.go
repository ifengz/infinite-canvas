package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

// comfyAdminBaseURL 返回 ComfyUI 地址：优先请求参数，其次后台 ComfyUI 配置。
func comfyAdminBaseURL(override string) (string, error) {
	if strings.TrimSpace(override) != "" {
		return comfyDirectBase(model.ModelChannel{ComfyURL: override})
	}
	settings, err := repository.GetSettings()
	if err != nil {
		return "", err
	}
	settings = normalizeSettings(settings)
	return comfyDirectBase(model.ModelChannel{ComfyURL: settings.Private.ComfyUI.URL})
}

func comfyUIDo(ctx context.Context, method, target string) ([]byte, error) {
	request, err := http.NewRequestWithContext(ctx, method, target, nil)
	if err != nil {
		return nil, err
	}
	response, err := comfyDirectHTTP.Do(request)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	data, err := io.ReadAll(io.LimitReader(response.Body, 128<<20))
	if err != nil {
		return nil, err
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return nil, fmt.Errorf("HTTP %d：%.300s", response.StatusCode, data)
	}
	return data, nil
}

// ListComfyUIWorkflows 读取 ComfyUI 机器用户目录下 workflows 文件夹的工作流文件名。
func ListComfyUIWorkflows(ctx context.Context, rawURL string) ([]string, error) {
	base, err := comfyAdminBaseURL(rawURL)
	if err != nil {
		return nil, err
	}
	data, err := comfyUIDo(ctx, http.MethodGet, base+"/userdata?dir=workflows")
	if err != nil {
		return nil, fmt.Errorf("读取 ComfyUI 工作流列表失败：%w", err)
	}
	var names []string
	if err := json.Unmarshal(data, &names); err != nil {
		return nil, errors.New("ComfyUI 工作流列表响应无效")
	}
	result := make([]string, 0, len(names))
	for _, name := range names {
		if strings.HasSuffix(strings.ToLower(strings.TrimSpace(name)), ".json") {
			result = append(result, name)
		}
	}
	sort.Strings(result)
	return result, nil
}

// InspectComfyUIWorkflow 读取 ComfyUI 机器上的一条工作流，画布格式自动转换为 API 格式并生成字段映射。
func InspectComfyUIWorkflow(ctx context.Context, rawURL, name string) (model.WorkflowEntry, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return model.WorkflowEntry{}, errors.New("工作流文件名不能为空")
	}
	base, err := comfyAdminBaseURL(rawURL)
	if err != nil {
		return model.WorkflowEntry{}, err
	}
	data, err := comfyUIDo(ctx, http.MethodGet, base+"/userdata/"+url.PathEscape("workflows/"+name))
	if err != nil {
		return model.WorkflowEntry{}, fmt.Errorf("读取 ComfyUI 工作流失败：%w", err)
	}
	var raw map[string]any
	if err := json.Unmarshal(data, &raw); err != nil {
		return model.WorkflowEntry{}, errors.New("ComfyUI 工作流 JSON 无效")
	}
	workflow := raw
	objectInfo, objectInfoErr := fetchComfyObjectInfo(ctx, base)
	if _, hasNodes := raw["nodes"].([]any); hasNodes {
		if objectInfoErr != nil {
			return model.WorkflowEntry{}, objectInfoErr
		}
		converted, err := convertComfyCanvasWorkflow(raw, objectInfo)
		if err != nil {
			return model.WorkflowEntry{}, err
		}
		workflow = converted
	} else {
		cleaned := map[string]any{}
		for id, rawNode := range raw {
			node, ok := rawNode.(map[string]any)
			if !ok {
				continue
			}
			if _, ok := node["class_type"].(string); !ok {
				continue
			}
			if _, ok := node["inputs"].(map[string]any); !ok {
				continue
			}
			cleaned[id] = node
		}
		if len(cleaned) == 0 {
			return model.WorkflowEntry{}, errors.New("ComfyUI 工作流没有可执行节点")
		}
		workflow = cleaned
	}
	title := strings.TrimSpace(strings.TrimSuffix(name, filepath.Ext(name)))
	if objectInfoErr != nil {
		// object_info 取不到时仍可导入，只是 COMBO 字段没有真实选项。
		objectInfo = nil
	}
	return model.WorkflowEntry{
		Provider: "comfyui", Kind: "workflow", WorkflowID: title, Title: title, ShortName: comfyShortName(title), Capability: "image", Enabled: true,
		Fields: discoverComfyFields(workflow, objectInfo), WorkflowJSON: workflow,
	}, nil
}

var comfyBracketPattern = regexp.MustCompile(`[（(【\[].*?[）)】\]]`)
var comfyNoiseSegmentPattern = regexp.MustCompile(`(?i)^(v?\d+(\.\d+)?|turbo|pro|plus|lite|fast|dev|hd|uhd|image|video|text|audio|h\d+|t2v|i2v|s2v|v2v|vosr2?|qwen.*|千问.*|minimax.*|moss.*|ace.*|flux.*|sdxl.*|wan.*|step.*|.*turbo.*)$`)

// comfyShortName 从工作流文件名提取适合工具栏按钮的简称（规则优化，保留管理员后续手改）。
func comfyShortName(title string) string {
	cleaned := strings.TrimSpace(title)
	cleaned = comfyBracketPattern.ReplaceAllString(cleaned, "")
	cleaned = strings.ReplaceAll(cleaned, "++", "+")
	cleaned = strings.NewReplacer("+_+", "+", "_+", "+", "+_", "+", "_", "-").Replace(cleaned)
	parts := strings.FieldsFunc(cleaned, func(r rune) bool {
		return r == '-' || r == '—' || r == '|' || r == '/' || r == ' ' || r == '\t' || r == '·'
	})
	kept := make([]string, 0, len(parts))
	for _, part := range parts {
		part = strings.TrimSpace(part)
		if part == "" || comfyNoiseSegmentPattern.MatchString(part) {
			continue
		}
		kept = append(kept, part)
	}
	result := strings.Trim(strings.TrimSuffix(strings.Join(kept, "-"), "版"), "-+ ")
	if result == "" {
		result = strings.TrimSpace(title)
	}
	runes := []rune(result)
	if len(runes) > 9 {
		result = string(runes[:9])
	}
	return result
}

type comfyObjectInfoCacheEntry struct {
	data      map[string]any
	fetchedAt time.Time
}

var comfyObjectInfoCache = struct {
	sync.Mutex
	entries map[string]comfyObjectInfoCacheEntry
}{entries: map[string]comfyObjectInfoCacheEntry{}}

func fetchComfyObjectInfo(ctx context.Context, base string) (map[string]any, error) {
	comfyObjectInfoCache.Lock()
	if cached, ok := comfyObjectInfoCache.entries[base]; ok && time.Since(cached.fetchedAt) < 2*time.Minute {
		comfyObjectInfoCache.Unlock()
		return cached.data, nil
	}
	comfyObjectInfoCache.Unlock()
	data, err := comfyUIDo(ctx, http.MethodGet, base+"/object_info")
	if err != nil {
		return nil, fmt.Errorf("读取 ComfyUI 节点信息失败：%w", err)
	}
	var info map[string]any
	if err := json.Unmarshal(data, &info); err != nil {
		return nil, errors.New("ComfyUI /object_info 响应无效")
	}
	comfyObjectInfoCache.Lock()
	comfyObjectInfoCache.entries[base] = comfyObjectInfoCacheEntry{data: info, fetchedAt: time.Now()}
	comfyObjectInfoCache.Unlock()
	return info, nil
}

// convertComfyCanvasWorkflow 将 ComfyUI 画布格式转换为可提交 /prompt 的 API 格式。
func convertComfyCanvasWorkflow(workflow, objectInfo map[string]any) (map[string]any, error) {
	rawNodes := comfySlice(workflow["nodes"])
	if len(rawNodes) == 0 {
		return nil, errors.New("画布 JSON 没有可执行节点")
	}
	links := map[string][]any{}
	for _, raw := range comfySlice(workflow["links"]) {
		items := comfySlice(raw)
		if len(items) < 4 {
			continue
		}
		links[comfyNumberKey(items[0])] = items
	}
	converted := make(map[string]any, len(rawNodes))
	for _, raw := range rawNodes {
		node, ok := raw.(map[string]any)
		if !ok {
			continue
		}
		nodeID := strings.TrimSpace(stringValue(node["id"]))
		classType := strings.TrimSpace(firstNonEmpty(stringValue(node["type"]), stringValue(node["class_type"])))
		if nodeID == "" || classType == "" || isComfyAnnotationNode(classType) {
			continue
		}
		if mode := int(comfyNumber(node["mode"])); mode == 2 || mode == 4 {
			return nil, fmt.Errorf("节点 %s 使用了静音或绕过模式，请从 ComfyUI 导出 API JSON", classType)
		}
		nodeInfo, ok := objectInfo[classType].(map[string]any)
		if !ok {
			return nil, fmt.Errorf("ComfyUI /object_info 未返回节点类型 %s", classType)
		}
		inputDefinitions, ok := nodeInfo["input"].(map[string]any)
		if !ok {
			return nil, fmt.Errorf("ComfyUI 节点 %s 缺少输入定义", classType)
		}
		inputOrder, ok := nodeInfo["input_order"].(map[string]any)
		if !ok {
			return nil, fmt.Errorf("ComfyUI 节点 %s 缺少 input_order", classType)
		}
		inputs := map[string]any{}
		socketInputs := map[string]bool{}
		widgetNames := map[string]string{}
		for _, rawInput := range comfySlice(node["inputs"]) {
			input, ok := rawInput.(map[string]any)
			if !ok {
				continue
			}
			fieldName := strings.TrimSpace(stringValue(input["name"]))
			if fieldName == "" {
				continue
			}
			socketInputs[fieldName] = true
			if widget, ok := input["widget"].(map[string]any); ok {
				widgetNames[fieldName] = firstNonEmpty(stringValue(widget["name"]), fieldName)
			}
			linkKey := comfyNumberKey(input["link"])
			link, exists := links[linkKey]
			if linkKey == "" || !exists {
				continue
			}
			if fromNode := strings.TrimSpace(stringValue(link[1])); fromNode != "" {
				inputs[fieldName] = []any{fromNode, int(comfyNumber(link[2]))}
			}
		}
		namedWidgets := map[string]any{}
		if rawNamed, ok := node["widgets_values_named"].(map[string]any); ok {
			for name, value := range rawNamed {
				namedWidgets[name] = value
			}
		}
		if rawNamed, ok := node["widgets_values"].(map[string]any); ok {
			for name, value := range rawNamed {
				namedWidgets[name] = value
			}
		}
		widgetValues := comfySlice(node["widgets_values"])
		widgetIndex := 0
		for _, group := range []string{"required", "optional"} {
			definitions, _ := inputDefinitions[group].(map[string]any)
			for _, rawName := range comfySlice(inputOrder[group]) {
				fieldName := strings.TrimSpace(stringValue(rawName))
				if fieldName == "" {
					continue
				}
				_, linked := inputs[fieldName]
				spec := comfySlice(definitions[fieldName])
				if len(spec) == 0 {
					continue
				}
				inputType := strings.TrimSpace(stringValue(spec[0]))
				if strings.HasPrefix(inputType, "COMFY_") {
					// 动态输入（如 COMFY_AUTOGROW_V3 的 images）不是普通控件，子输入已按 socket 名（images.image_1）写入 inputs
					continue
				}
				_, comboWidget := spec[0].([]any)
				widgetBacked := comboWidget
				for _, candidate := range strings.Split(inputType, ",") {
					switch strings.TrimSpace(candidate) {
					case "STRING", "INT", "FLOAT", "BOOLEAN", "COMBO":
						widgetBacked = true
					}
				}
				specOptions := map[string]any{}
				if len(spec) > 1 {
					specOptions, _ = spec[1].(map[string]any)
				}
				if widgetNames[fieldName] != "" {
					// 画布节点声明了该控件（含 GHCOLOR 等自定义控件类型）
					widgetBacked = true
				}
				if comfyBool(firstComfyValue(specOptions["forceInput"], specOptions["force_input"])) {
					widgetBacked = false
				}
				if socketInputs[fieldName] && widgetNames[fieldName] == "" {
					widgetBacked = false
				}
				if !widgetBacked {
					continue
				}
				widgetName := firstNonEmpty(widgetNames[fieldName], fieldName)
				value, found := namedWidgets[widgetName]
				if !found && widgetName != fieldName {
					value, found = namedWidgets[fieldName]
				}
				if !found && widgetIndex < len(widgetValues) {
					value, found = widgetValues[widgetIndex], true
				}
				if widgetIndex < len(widgetValues) {
					widgetIndex++
					if widgetIndex < len(widgetValues) {
						control := strings.ToLower(strings.TrimSpace(stringValue(widgetValues[widgetIndex])))
						if comfyBool(specOptions["control_after_generate"]) || (isComfySeedField(fieldName) && (control == "fixed" || control == "increment" || control == "decrement" || control == "randomize")) {
							widgetIndex++
						}
					}
				}
				if linked {
					continue
				}
				if !found {
					if group == "required" {
						return nil, fmt.Errorf("节点 %s 缺少必填控件 %s 的值", classType, fieldName)
					}
					continue
				}
				if values, ok := value.([]any); ok {
					inputs[fieldName] = map[string]any{"__value__": values}
				} else {
					inputs[fieldName] = value
				}
			}
		}
		apiNode := map[string]any{"class_type": classType, "inputs": inputs}
		if title := firstNonEmpty(stringValue(node["title"]), comfyNodeTitle(node)); title != "" {
			apiNode["_meta"] = map[string]any{"title": title}
		}
		converted[nodeID] = apiNode
	}
	if len(converted) == 0 {
		return nil, errors.New("画布 JSON 没有可执行节点")
	}
	return converted, nil
}

func discoverComfyFields(workflow map[string]any, objectInfo map[string]any) []model.WorkflowFieldMapping {
	ids := make([]string, 0, len(workflow))
	for id := range workflow {
		ids = append(ids, id)
	}
	sort.Slice(ids, func(i, j int) bool {
		return comfyNumber(ids[i]) < comfyNumber(ids[j])
	})
	fields := make([]model.WorkflowFieldMapping, 0)
	imageOrder := 0
	for _, nodeID := range ids {
		node, ok := workflow[nodeID].(map[string]any)
		if !ok {
			continue
		}
		classType := stringValue(node["class_type"])
		title := ""
		if meta, ok := node["_meta"].(map[string]any); ok {
			title = stringValue(meta["title"])
		}
		inputs, ok := node["inputs"].(map[string]any)
		if !ok {
			continue
		}
		names := make([]string, 0, len(inputs))
		for name := range inputs {
			names = append(names, name)
		}
		sort.Strings(names)
		for _, fieldName := range names {
			value := inputs[fieldName]
			if _, isLink := value.([]any); isLink {
				continue
			}
			if wrapped, ok := value.(map[string]any); ok {
				if inner, has := wrapped["__value__"]; has {
					value = inner
				}
			}
			field := model.WorkflowFieldMapping{
				NodeID: nodeID, ClassType: classType, FieldName: fieldName, Label: fieldName,
				FieldType: comfyFieldType(value), FieldValue: value, Enabled: comfyBoolPtr(true),
			}
			// COMBO 字段的真实可选项来自 object_info，避免运行时臆造档位（如放大倍数 x1/x2/x4）。
			if options := comfyFieldOptions(objectInfo, classType, fieldName); len(options) > 0 {
				field.Options = options
			}
			switch source := comfyFieldSource(classType, fieldName, title); source {
			case "referenceImage":
				imageOrder++
				field.Source, field.ImageOrder, field.Required = source, imageOrder, imageOrder == 1
			case "mask", "prompt", "aspectRatio":
				field.Source = source
			}
			if isComfySeedField(fieldName) {
				field.RandomEnabled, field.Min, field.Max = true, 0, 4294967295
			}
			fields = append(fields, field)
		}
	}
	return fields
}

func comfyFieldSource(classType, fieldName, title string) string {
	cls := strings.ToLower(classType)
	name := strings.ToLower(strings.TrimSpace(fieldName))
	if strings.Contains(cls, "loadimage") && name == "image" {
		if strings.Contains(cls, "mask") {
			return "mask"
		}
		return "referenceImage"
	}
	if strings.Contains(fieldName, "提示词") || (strings.Contains(title, "提示词") && (name == "value" || name == "text" || name == "prompt" || name == "string")) {
		return "prompt"
	}
	if (strings.Contains(cls, "prompt") || strings.Contains(cls, "textencode")) && (name == "prompt" || name == "text" || name == "positive_prompt") {
		return "prompt"
	}
	if name == "aspect_ratio" && strings.Contains(cls, "resolution") {
		return "aspectRatio"
	}
	return ""
}

// comfyFieldOptions 从 object_info 取 COMBO 字段的真实选项列表。
// object_info[classType].input.{required|optional}[fieldName][0] 为 []any 时即选项数组。
func comfyFieldOptions(objectInfo map[string]any, classType, fieldName string) []any {
	if objectInfo == nil {
		return nil
	}
	nodeSpec, ok := objectInfo[classType].(map[string]any)
	if !ok {
		return nil
	}
	inputDefs, _ := nodeSpec["input"].(map[string]any)
	for _, group := range []string{"required", "optional"} {
		defs, _ := inputDefs[group].(map[string]any)
		spec, ok := defs[fieldName].([]any)
		if !ok || len(spec) == 0 {
			continue
		}
		if options, ok := spec[0].([]any); ok && len(options) > 0 {
			return options
		}
	}
	return nil
}

func comfyFieldType(value any) string {
	switch value.(type) {
	case bool:
		return "BOOLEAN"
	case float64, int, int64:
		if f, ok := value.(float64); ok && f != float64(int64(f)) {
			return "NUMBER"
		}
		return "INTEGER"
	default:
		return "TEXT"
	}
}

func isComfySeedField(name string) bool {
	key := strings.ToLower(strings.TrimSpace(name))
	if strings.Contains(key, "模式") || strings.Contains(key, "mode") || strings.Contains(key, "control") {
		return false
	}
	return key == "seed" || strings.HasSuffix(key, "seed") || strings.Contains(key, "noise_seed") || strings.Contains(name, "种子")
}

func isComfyAnnotationNode(classType string) bool {
	normalized := strings.ToLower(strings.TrimSpace(classType))
	return normalized == "note" || strings.HasPrefix(normalized, "note:") || normalized == "markdownnote" || strings.HasPrefix(normalized, "markdownnote:") ||
		normalized == "label" || normalized == "addlabel" || normalized == "label (rgthree)" || normalized == "fast groups bypasser" || normalized == "fast groups bypasser (rgthree)"
}

func comfyNodeTitle(node map[string]any) string {
	if title := stringValue(node["title"]); title != "" {
		return title
	}
	if properties, ok := node["properties"].(map[string]any); ok {
		return stringValue(properties["Node name for S&R"])
	}
	return ""
}

func comfySlice(value any) []any {
	items, _ := value.([]any)
	return items
}

func comfyNumber(value any) float64 {
	switch item := value.(type) {
	case float64:
		return item
	case int:
		return float64(item)
	case int64:
		return float64(item)
	case json.Number:
		number, _ := item.Float64()
		return number
	case string:
		number, _ := strconv.ParseFloat(strings.TrimSpace(item), 64)
		return number
	default:
		return 0
	}
}

func comfyNumberKey(value any) string {
	switch item := value.(type) {
	case float64:
		if item == float64(int64(item)) {
			return strconv.FormatInt(int64(item), 10)
		}
		return strconv.FormatFloat(item, 'f', -1, 64)
	case int:
		return strconv.Itoa(item)
	case int64:
		return strconv.FormatInt(item, 10)
	case string:
		return strings.TrimSpace(item)
	default:
		return ""
	}
}

func comfyBool(value any) bool {
	switch item := value.(type) {
	case bool:
		return item
	case string:
		return strings.EqualFold(strings.TrimSpace(item), "true")
	case float64:
		return item != 0
	default:
		return false
	}
}

func comfyBoolPtr(value bool) *bool {
	return &value
}

func firstComfyValue(values ...any) any {
	for _, value := range values {
		if value != nil {
			if text, ok := value.(string); ok && strings.TrimSpace(text) == "" {
				continue
			}
			return value
		}
	}
	return nil
}
