package handler

import (
	"encoding/json"
	"io"
	"log"
	"net/http"
	"strconv"

	"github.com/tigerowo/infinite-canvas/service"
)

func Inspirations(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	result, err := service.Inspirations(r.Context(), parseQuery(r))
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, result)
}

func SaveInspiration(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, service.MaxInspirationBytes+(64<<10))
	file, _, err := r.FormFile("file")
	if err != nil {
		Fail(w, "请选择 32 MB 以内的图片")
		return
	}
	defer file.Close()
	data, err := io.ReadAll(file)
	if err != nil {
		FailError(w, err)
		return
	}
	saved, err := service.SaveInspiration(r.Context(), data, r.PostFormValue("title"), r.PostFormValue("sourceUrl"), r.PostFormValue("sourceImageUrl"))
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, saved)
}

func InspirationContent(w http.ResponseWriter, r *http.Request, id string) {
	w.Header().Set("Cache-Control", "private, no-store")
	item, stream, err := service.ReadInspiration(r.Context(), id)
	if err != nil {
		FailError(w, err)
		return
	}
	defer stream.Close()
	w.Header().Set("Content-Type", item.MimeType)
	w.Header().Set("Content-Length", strconv.FormatInt(item.Bytes, 10))
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if _, err := io.Copy(w, stream); err != nil {
		log.Printf("inspiration read failed: %v", err)
	}
}

func ChangeInspiration(w http.ResponseWriter, r *http.Request, id string) {
	var request struct {
		Action string `json:"action"`
	}
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		Fail(w, "灵感操作格式错误")
		return
	}
	if request.Action == "copy" {
		copyID, err := service.CopyInspiration(r.Context(), id)
		if err != nil {
			FailError(w, err)
			return
		}
		OK(w, copyID)
		return
	}
	if err := service.ChangeInspiration(r.Context(), id, request.Action); err != nil {
		FailError(w, err)
		return
	}
	OK(w, true)
}
