// 内置站点目录：page 对应 manifest.content_scripts[0].matches，images 对应 manifest.host_permissions
const SITES = [
    { category: "设计社区", name: "花瓣", desc: "国内设计灵感采集，发现页图量大", url: "https://huaban.com/discovery", page: "https://*.huaban.com/*", images: ["https://*.huaban.com/*"], icon: "site-icons/huaban.png" },
    { category: "设计社区", name: "Pinterest", desc: "全球灵感图库，按主题推荐", url: "https://www.pinterest.com/", page: "https://*.pinterest.com/*", images: ["https://*.pinimg.com/*"], icon: "site-icons/pinterest.png" },
    { category: "设计社区", name: "站酷", desc: "国内设计师作品社区，家电家居详情页多", url: "https://www.zcool.com.cn/", page: "https://*.zcool.com.cn/*", images: ["https://*.zcool.cn/*", "https://*.zcool.com.cn/*"], icon: "site-icons/zcool.png" },
    { category: "设计社区", name: "Behance", desc: "作品集与整套电商 Listing 版式", url: "https://www.behance.net/", page: "https://*.behance.net/*", images: ["https://*.behance.net/*"], icon: "site-icons/behance.png" },

    { category: "家居与素材", name: "一兜糖", desc: "国内家居实景与软装参考", url: "https://www.yidoutang.com/", page: "https://*.yidoutang.com/*", images: ["https://*.yidoutang.com/*"], icon: "site-icons/yidoutang.png" },
    { category: "家居与素材", name: "Unsplash", desc: "免费可商用高清实拍", url: "https://unsplash.com/", page: "https://*.unsplash.com/*", images: ["https://*.unsplash.com/*"], icon: "site-icons/unsplash.png" },
    { category: "家居与素材", name: "Pexels", desc: "免费可商用图片与视频", url: "https://www.pexels.com/", page: "https://*.pexels.com/*", images: ["https://*.pexels.com/*"], icon: "site-icons/pexels.png" },
];
