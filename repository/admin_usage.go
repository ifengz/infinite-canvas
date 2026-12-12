package repository

import "github.com/tigerowo/infinite-canvas/model"

func TaskUsage(from, to string) ([]model.UsageRecord, error) {
	db, err := DB()
	if err != nil {
		return nil, err
	}
	var records []model.UsageRecord
	for kind, task := range map[string]any{"图片": &model.CanvasImageTask{}, "视频": &model.VideoTask{}, "音频": &model.CanvasAudioTask{}} {
		var rows []model.UsageRecord
		err := db.Model(task).Select("created_at AS usage_day, user_id, user_display_name, model, channel_id, channel_name, status, amount_cny, upstream_points, cost_source").
			Where("created_at >= ? AND created_at < ?", from, to).Scan(&rows).Error
		if err != nil {
			return nil, err
		}
		for index := range rows {
			rows[index].Kind = kind
		}
		records = append(records, rows...)
	}
	return records, nil
}
