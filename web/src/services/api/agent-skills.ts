import { apiDelete, apiGet, apiPost } from "@/services/api/request";

export const AGENT_SKILL_CONTENT_MAX_LENGTH = 20_000;
export const AGENT_SKILL_FILE_MAX_LENGTH = 50_000;

export type AgentSkillFile = {
    path: string;
    kind: "folder" | "file";
    content: string;
    sort: number;
    createdAt?: string;
    updatedAt?: string;
};

export type AgentSkill = {
    id: string;
    ownerUserId: string;
    source: "system" | "user";
    name: string;
    description: string;
    coverUrl: string;
    coverStorageKey: string;
    content: string;
    enabled: boolean;
    sort: number;
    createdAt: string;
    updatedAt: string;
    hasFiles?: boolean;
    files?: AgentSkillFile[];
};

export function fetchSystemAgentSkills() {
    return apiGet<AgentSkill[]>("/api/agent-skills");
}

export function fetchSystemAgentSkillFile(id: string, path: string) {
    return apiGet<AgentSkillFile>(`/api/agent-skills/${encodeURIComponent(id)}/file`, { path });
}

export function fetchUserAgentSkills(token: string) {
    return apiGet<AgentSkill[]>("/api/v1/agent-skills", undefined, token);
}

export function fetchUserAgentSkillFiles(token: string, id: string) {
    return apiGet<AgentSkillFile[]>(`/api/v1/agent-skills/${encodeURIComponent(id)}/files`, undefined, token);
}

export function fetchUserAgentSkillFile(token: string, id: string, path: string) {
    return apiGet<AgentSkillFile>(`/api/v1/agent-skills/${encodeURIComponent(id)}/file`, { path }, token);
}

export type AgentSkillDraft = {
    name: string;
    content: string;
    model: string;
};

export function draftUserAgentSkill(token: string, input: { prompt: string; records?: string[]; model?: string; channelMode?: string; baseUrl?: string; apiKey?: string; protocol?: string }) {
    return apiPost<AgentSkillDraft>("/api/v1/agent-skills/draft", input, token);
}

export function saveUserAgentSkill(token: string, skill: Partial<AgentSkill>) {
    return apiPost<AgentSkill>("/api/v1/agent-skills", skill, token);
}

export function deleteUserAgentSkill(token: string, id: string) {
    return apiDelete<boolean>(`/api/v1/agent-skills/${encodeURIComponent(id)}`, token);
}
