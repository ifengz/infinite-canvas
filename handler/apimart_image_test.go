package handler

import (
	"net/http"
	"testing"
)

func TestAsyncImageTaskFailureDoesNotSwitchChannel(t *testing.T) {
	if !asyncImageTaskFailed(http.StatusOK, "content policy violation") {
		t.Fatal("task failure must be marked local and skip failover")
	}
	if asyncImageTaskFailed(http.StatusOK, "insufficient credits") || asyncImageTaskFailed(http.StatusTooManyRequests, "rate limited") {
		t.Fatal("channel failures must keep failover")
	}
}
