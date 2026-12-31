package handler

import "testing"

func TestNormalizeVideoPayloadMapDoesNotCreateCycles(t *testing.T) {
	tests := []struct {
		name    string
		payload string
		wantID  string
	}{
		{name: "object data", payload: `{"code":0,"data":{"task_id":"task-object","status":"queued"}}`, wantID: "task-object"},
		{name: "array data", payload: `{"code":0,"data":[{"task_id":"task-array","status":"queued"}]}`, wantID: "task-array"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			parsed := parseVideoTaskPayload([]byte(test.payload), "wan3.0-video")
			if parsed.UpstreamTaskID != test.wantID {
				t.Fatalf("task id = %q, want %q", parsed.UpstreamTaskID, test.wantID)
			}
			if message := readNormalizedVideoError([]byte(test.payload)); message != "" {
				t.Fatalf("unexpected error: %q", message)
			}
		})
	}
}
