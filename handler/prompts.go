package handler

import (
	"net/http"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/service"
)

func Prompts(w http.ResponseWriter, r *http.Request) {
	result, err := service.ListPrompts(parseQuery(r))
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, result)
}

// PromptCategories 返回前台可见的提示词分类，不暴露来源地址与字段映射。
func PromptCategories(w http.ResponseWriter, r *http.Request) {
	items := []model.PromptCategory{}
	for _, item := range service.ListPromptCategories() {
		if !item.Enabled {
			continue
		}
		item.SourceURL, item.FieldMap = "", nil
		items = append(items, item)
	}
	OK(w, items)
}
