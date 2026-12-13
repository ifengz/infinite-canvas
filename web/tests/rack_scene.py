import json
import sys
from pathlib import Path

from rack_kitchen import kitchen
from rack_product import product


directory = Path(sys.argv[1])
objects = product() + kitchen()
for name, eye, target, lens in [
    ("rack-kitchen", [95, -132, 81], [10, 0, 19], 43),
    ("rack-side", [-65, -137, 91], [10, 0, 18], 45),
]:
    plan = dict(product="COMFYHOME · 黑色双层伸缩沥水架 · B0HCK5DR3G", setting="印度家庭厨房，窗边石材台面，托架展开至水槽上方。根据商品图重建，尺寸为估计值。",
                camera=dict(eye=eye, target=target, lens=lens), objects=objects)
    (directory / f"{name}.json").write_text(json.dumps(plan, ensure_ascii=False), encoding="utf-8")
    (directory / f"{name}-preview.json").write_text(json.dumps(dict(plan, width=800, height=450)), encoding="utf-8")
    print(name, len(objects))
