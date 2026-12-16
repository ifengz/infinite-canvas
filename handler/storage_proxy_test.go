package handler

import (
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"testing"
)

func TestProxyImageLimit(t *testing.T) {
	image := bytes.Repeat([]byte{1}, maxProxyImageBytes+1)
	for _, test := range []struct {
		name    string
		size    int
		chunked bool
		status  int
	}{
		{"below", maxProxyImageBytes - 1, false, 200},
		{"exact", maxProxyImageBytes, true, 200},
		{"over", maxProxyImageBytes + 1, false, 413},
		{"over-chunked", maxProxyImageBytes + 1, true, 413},
	} {
		t.Run(test.name, func(t *testing.T) {
			upstream := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
				writer.Header().Set("Content-Type", "image/png")
				if test.chunked {
					writer.(http.Flusher).Flush()
				} else {
					writer.Header().Set("Content-Length", strconv.Itoa(test.size))
				}
				_, _ = writer.Write(image[:test.size])
			}))
			defer upstream.Close()
			proxy := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
				proxyImage(writer, request, upstream.Client(), false)
			}))
			defer proxy.Close()
			response, err := proxy.Client().Get(proxy.URL + "/api/proxy-image?url=" + url.QueryEscape(upstream.URL))
			if err != nil {
				t.Fatal(err)
			}
			defer response.Body.Close()
			count, err := io.Copy(io.Discard, response.Body)
			t.Logf("upstream=%d status=%d returned=%d", test.size, response.StatusCode, count)
			if err != nil || response.StatusCode != test.status || (test.status == 200 && count != int64(test.size)) || (test.status == 413 && count >= 1024) {
				t.Fatalf("unexpected proxy response: %v", err)
			}
		})
	}
}
