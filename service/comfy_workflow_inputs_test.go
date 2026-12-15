package service

import (
	"testing"

	"github.com/tigerowo/infinite-canvas/model"
)

func TestWorkflowInputSummary(t *testing.T) {
	scaleEntry := model.WorkflowEntry{
		WorkflowJSON: map[string]any{
			"16": map[string]any{"class_type": "easy int", "inputs": map[string]any{"value": float64(2)}},
			"19": map[string]any{"class_type": "TestUpscaleNode", "inputs": map[string]any{"upscale": []any{"16", float64(0)}}},
		},
		Fields: []model.WorkflowFieldMapping{
			{NodeID: "17", FieldName: "image", Source: "referenceImage", ImageOrder: 1, Required: true},
			{NodeID: "16", FieldName: "value", FieldValue: float64(2)},
		},
	}
	got := workflowInputSummary(scaleEntry)
	if got.Prompt || got.Mask || got.AspectRatio {
		t.Fatalf("unexpected text inputs: %+v", got)
	}
	if got.ImageSlots != 1 {
		t.Fatalf("image slots = %d, want 1", got.ImageSlots)
	}
	if got.Scale == nil || got.Scale.NodeID != "16" || got.Scale.FieldName != "value" || got.Scale.Default != 2 {
		t.Fatalf("scale = %+v, want node 16 value default 2", got.Scale)
	}

	required := workflowInputSummary(model.WorkflowEntry{
		Fields: []model.WorkflowFieldMapping{
			{NodeID: "29", FieldName: "提示词", Source: "prompt", Required: true},
			{NodeID: "900", FieldName: "image", Source: "mask", Required: true},
			{NodeID: "27", FieldName: "aspect_ratio", Source: "aspectRatio"},
		},
	})
	if !required.Prompt || !required.PromptRequired || !required.Mask || !required.MaskRequired || !required.AspectRatio {
		t.Fatalf("required inputs = %+v", required)
	}

	optional := workflowInputSummary(model.WorkflowEntry{
		Fields: []model.WorkflowFieldMapping{
			{NodeID: "14", FieldName: "value", Source: "prompt", FieldValue: "Remove the watermarks"},
		},
	})
	if !optional.Prompt || optional.PromptRequired {
		t.Fatalf("prompt with default should be optional: %+v", optional)
	}

	multi := workflowInputSummary(model.WorkflowEntry{
		Fields: []model.WorkflowFieldMapping{
			{NodeID: "5", FieldName: "image", Source: "referenceImage", ImageOrder: 1},
			{NodeID: "26", FieldName: "image", Source: "referenceImage", ImageOrder: 10},
		},
	})
	if multi.ImageSlots != 10 {
		t.Fatalf("image slots = %d, want 10", multi.ImageSlots)
	}

	// 节点内直接写倍数的放大节点（upscale_factor = "x4"）也应识别为倍数输入。
	inline := workflowInputSummary(model.WorkflowEntry{
		WorkflowJSON: map[string]any{
			"151": map[string]any{"class_type": "TestUpscaleNode", "inputs": map[string]any{"upscale_factor": "x4"}},
		},
		Fields: []model.WorkflowFieldMapping{
			{NodeID: "90", FieldName: "image", Source: "referenceImage", ImageOrder: 1},
			{NodeID: "151", FieldName: "upscale_factor", FieldType: "TEXT", FieldValue: "x4"},
		},
	})
	if inline.Scale == nil || inline.Scale.NodeID != "151" || inline.Scale.FieldName != "upscale_factor" || inline.Scale.Default != 4 {
		t.Fatalf("inline scale = %+v, want node 151 upscale_factor default 4", inline.Scale)
	}
	if len(inline.Scale.Options) == 0 || inline.Scale.Options[0] != "x1" {
		t.Fatalf("inline scale options = %+v, want x-prefixed options", inline.Scale.Options)
	}
	for _, option := range inline.Scale.Options {
		if option == "x3" {
			t.Fatalf("inline scale options should not contain x3: %+v", inline.Scale.Options)
		}
	}

	// Switch 节点控制的布尔字段应暴露成开关，标签取 on_true 分支（原图）语义。
	toggled := workflowInputSummary(model.WorkflowEntry{
		WorkflowJSON: map[string]any{
			"90":  map[string]any{"class_type": "LoadImage", "inputs": map[string]any{"image": "x.png"}},
			"140": map[string]any{"class_type": "ResizeImageMaskNode", "inputs": map[string]any{"input": []any{"90", float64(0)}}},
			"184": map[string]any{"class_type": "ComfySwitchNode", "inputs": map[string]any{"switch": []any{"185", float64(0)}, "on_true": []any{"90", float64(0)}, "on_false": []any{"140", float64(0)}}},
			"185": map[string]any{"class_type": "PrimitiveBoolean", "inputs": map[string]any{"value": true}},
		},
		Fields: []model.WorkflowFieldMapping{
			{NodeID: "185", FieldName: "value", FieldType: "BOOLEAN", FieldValue: true},
		},
	})
	if toggled.Toggle == nil || toggled.Toggle.NodeID != "185" || toggled.Toggle.FieldName != "value" || !toggled.Toggle.Default {
		t.Fatalf("toggle = %+v, want node 185 value default true", toggled.Toggle)
	}
	if toggled.Toggle.Label != "使用原图" {
		t.Fatalf("toggle label = %q, want 使用原图", toggled.Toggle.Label)
	}
}
