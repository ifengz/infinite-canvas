"use client";

import { BarChartOutlined, DollarOutlined, FileTextOutlined, HomeOutlined, LogoutOutlined, MenuOutlined, PictureOutlined, SettingOutlined, ToolOutlined, TransactionOutlined, UserOutlined, VideoCameraOutlined } from "@ant-design/icons";
import { ProConfigProvider } from "@ant-design/pro-components";
import { Button, Dropdown, Flex, Layout, Menu, Typography, theme } from "antd";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { useEffect } from "react";

import { UserStatusActions } from "@/components/layout/user-status-actions";
import { adminLayoutStyle } from "@/lib/app-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import { useUserStore } from "@/stores/use-user-store";

const adminMenus = [
    { key: "/admin/users", icon: <UserOutlined />, label: "用户管理" },
    { key: "/admin/usage", icon: <BarChartOutlined />, label: "使用统计" },
    { key: "/admin/credit-logs", icon: <TransactionOutlined />, label: "算力点日志" },
    { key: "/admin/image-tasks", icon: <PictureOutlined />, label: "图片记录" },
    { key: "/admin/gemini-desktop", icon: <ToolOutlined />, label: "Gemini 拆层" },
    { key: "/admin/video-tasks", icon: <VideoCameraOutlined />, label: "视频记录" },
    { key: "/admin/model-prices", icon: <DollarOutlined />, label: "模型成本价" },
    { key: "/admin/prompts", icon: <FileTextOutlined />, label: "提示词管理" },
    { key: "/admin/skills", icon: <ToolOutlined />, label: "Skill 管理" },
    { key: "/admin/assets", icon: <PictureOutlined />, label: "素材库" },
    { key: "/admin/settings", icon: <SettingOutlined />, label: "系统设置" },
];

export default function AdminLayout({ children }: { children: ReactNode }) {
    const { token: antToken } = theme.useToken();
    const dark = useThemeStore((state) => state.theme) === "dark";
    const router = useRouter();
    const pathname = usePathname();
    const token = useUserStore((state) => state.token);
    const role = useUserStore((state) => state.user?.role);
    const isReady = useUserStore((state) => state.isReady);
    const logout = useUserStore((state) => state.clearSession);
    const activeMenu = adminMenus.find((item) => pathname.startsWith(item.key));
    const activeKey = activeMenu?.key ?? "";
    const pageTitle = activeKey === "/admin/assets" ? "素材库管理" : activeMenu?.label ?? "用户管理";

    useEffect(() => {
        if (!isReady) return;
        if (!token) {
            router.replace("/login?redirect=/admin");
            return;
        }
        if (role !== "admin") {
            router.replace("/");
        }
    }, [isReady, router, token, role]);

    if (!isReady || !token || role !== "admin") {
        // 用主题 CSS 变量做背景，而不是 antd 的 colorBgLayout 内联值：
        // 服务端默认走深色主题，内联 #000 会在浅色用户刷新时先刷出一整屏纯黑。
        return (
            <div className="flex min-h-screen items-center justify-center bg-background">
                <div className="size-6 animate-spin rounded-full border-2 border-stone-200 border-t-stone-500 dark:border-stone-800 dark:border-t-stone-400" />
            </div>
        );
    }

    return (
        <Layout hasSider className="admin-layout" style={{ height: "100dvh", overflow: "hidden", background: antToken.colorBgLayout }}>
            <Layout.Sider className="hidden! lg:block!" width={adminLayoutStyle.siderWidth} style={{ background: antToken.colorBgContainer, borderRight: `1px solid ${antToken.colorBorderSecondary}` }}>
                <Flex align="center" gap={12} style={{ height: adminLayoutStyle.brandHeight, padding: "0 20px", borderBottom: `1px solid ${antToken.colorBorderSecondary}` }}>
                    <span aria-hidden style={{ display: "inline-block", width: 30, height: 30, background: antToken.colorText, WebkitMask: "url(/logo.svg) center / contain no-repeat", mask: "url(/logo.svg) center / contain no-repeat" }} />
                    <Typography.Text strong style={{ fontSize: 18, letterSpacing: 0 }}>
                        无限画布
                    </Typography.Text>
                </Flex>
                <Menu
                    mode="inline"
                    selectedKeys={[activeKey]}
                    style={adminLayoutStyle.menu}
                    items={adminMenus.map((item) => ({
                        ...item,
                        label: (
                            <Link href={item.key} style={{ color: "inherit" }}>
                                {item.label}
                            </Link>
                        ),
                        style: adminLayoutStyle.menuItem,
                    }))}
                />
                <Flex vertical gap={8} style={{ padding: 12, borderTop: `1px solid ${antToken.colorBorderSecondary}`, background: antToken.colorBgContainer }}>
                    <Button block icon={<HomeOutlined />} href="/canvas" target="_blank" rel="noreferrer">
                        前往画布
                    </Button>
                    <Button block icon={<LogoutOutlined />} onClick={logout}>
                        退出登录
                    </Button>
                </Flex>
            </Layout.Sider>
            <Layout style={{ background: antToken.colorBgLayout }}>
                <Layout.Header className="px-3! md:px-6!"
                    style={{ display: "flex", alignItems: "center", justifyContent: "space-between", height: adminLayoutStyle.headerHeight, padding: 0, background: antToken.colorBgContainer, borderBottom: `1px solid ${antToken.colorBorderSecondary}` }}
                >
                    <Flex align="center" gap={8}>
                        <Dropdown trigger={["click"]} menu={{
                            selectedKeys: [activeKey],
                            items: [...adminMenus, { key: "/canvas", icon: <HomeOutlined />, label: "前往画布" }],
                            onClick: ({ key }) => router.push(key),
                        }}>
                            <Button className="lg:hidden!" type="text" aria-label="后台导航" icon={<MenuOutlined />} />
                        </Dropdown>
                        <Typography.Title level={1} style={{ margin: 0, fontSize: 18, lineHeight: "26px" }}>{pageTitle}</Typography.Title>
                    </Flex>
                    <Flex align="center" gap={4}>
                        <UserStatusActions showConfig={false} />
                    </Flex>
                </Layout.Header>
                <Layout.Content style={{ minHeight: 0, overflow: "auto" }}><ProConfigProvider dark={dark}>{children}</ProConfigProvider></Layout.Content>
            </Layout>
        </Layout>
    );
}
