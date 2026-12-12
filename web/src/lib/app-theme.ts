import type { CSSProperties } from "react";
import type { ThemeConfig } from "antd";
import { theme as antdTheme } from "antd";
import { workbenchTheme } from "./canvas-theme";

const neutral = {
    light: {
        primary: "#171717",
        primaryHover: "#000000",
        primaryText: "#ffffff",
        menuBg: "#f5f5f5",
        menuText: "#171717",
        selectActiveBg: "#f5f5f5",
        selectSelectedBg: "#f0f0f0",
        selectText: "#171717",
        tableSelectedBg: "rgba(17, 17, 17, 0.05)",
        tableSelectedHoverBg: "rgba(17, 17, 17, 0.08)",
    },
    dark: {
        primary: "#c9c9c9",
        primaryHover: "#d8d8d8",
        primaryText: "#1d1d1d",
        menuBg: "#393939",
        menuText: "#e0e0e0",
        selectActiveBg: "#303030",
        selectSelectedBg: "#3b3b3b",
        selectText: "#e0e0e0",
        tableSelectedBg: "#373737",
        tableSelectedHoverBg: "#404040",
    },
};

export const adminLayoutStyle = {
    siderWidth: 232,
    headerHeight: 56,
    brandHeight: 56,
    menu: { borderInlineEnd: 0, padding: "18px 12px", fontSize: 15 } satisfies CSSProperties,
    menuItem: { height: 44, lineHeight: "44px", marginBlock: 4, borderRadius: 8 } satisfies CSSProperties,
};

export function getAntThemeConfig(dark: boolean, pathname = ""): ThemeConfig {
    const color = dark ? neutral.dark : neutral.light;
    const mode = dark ? "dark" : "light";
    const workspace = workbenchTheme(pathname, mode);

    return {
        algorithm: dark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
        cssVar: { key: workspace ? `workbench-${pathname.slice(1)}-${mode}` : `infinite-canvas-${mode}` },
        token: {
            colorPrimary: color.primary,
            colorInfo: color.primary,
            colorLink: color.primary,
            colorLinkHover: color.primaryHover,
            colorLinkActive: color.primary,
            colorTextLightSolid: color.primaryText,
            ...(dark && {
                colorBgBase: "#1d1d1d",
                colorBgContainer: "#252525",
                colorBgElevated: "#2b2b2b",
                colorBgSpotlight: "#353535",
                colorTextBase: "#e0e0e0",
                colorText: "#e0e0e0",
                colorTextSecondary: "#acacac",
                colorTextTertiary: "#959595",
                colorTextPlaceholder: "#959595",
                colorBorder: "#494949",
                colorBorderSecondary: "#393939",
                colorPrimaryHover: "#bebebe",
                colorPrimaryActive: "#a2a2a2",
                colorPrimaryBg: color.selectSelectedBg,
                colorPrimaryBgHover: color.tableSelectedHoverBg,
                controlItemBgHover: color.selectActiveBg,
                controlItemBgActive: color.selectSelectedBg,
                controlOutline: "rgba(201,201,201,.14)",
                motionDurationMid: "0.15s",
            }),
            ...(workspace && {
                colorBgBase: workspace.canvas.background,
                colorBgLayout: workspace.canvas.background,
                colorBgContainer: workspace.node.panel,
                colorBgElevated: workspace.node.panel,
                colorFillSecondary: workspace.node.fill,
                colorFillTertiary: workspace.node.fill,
                colorText: workspace.node.text,
                colorTextHeading: workspace.node.text,
                colorTextSecondary: workspace.node.muted,
                colorTextPlaceholder: workspace.node.placeholder,
                colorBorder: workspace.node.stroke,
                colorBorderSecondary: workspace.node.stroke,
                colorPrimary: workspace.node.activeStroke,
                colorPrimaryHover: workspace.node.activeStroke,
                colorPrimaryActive: workspace.node.activeStroke,
                colorPrimaryBg: workspace.toolbar.activeBg,
                colorLink: workspace.node.activeStroke,
                colorInfo: workspace.node.activeStroke,
                controlItemBgHover: workspace.node.fill,
                controlItemBgActive: workspace.toolbar.activeBg,
            }),
        },
        components: {
            ...(dark && {
                Input: { colorBgContainer: "#2b2b2b", hoverBorderColor: "#686868", activeBorderColor: "#929292" },
                InputNumber: { colorBgContainer: "#2b2b2b", hoverBorderColor: "#686868", activeBorderColor: "#929292" },
                Tooltip: { colorTextLightSolid: "#e0e0e0" },
            }),
            Button: {
                primaryShadow: "none",
                ...(dark && { defaultHoverBg: color.selectActiveBg, defaultHoverBorderColor: "#686868", defaultHoverColor: color.menuText }),
            },
            Menu: {
                itemActiveBg: color.menuBg,
                itemHoverBg: dark ? color.selectActiveBg : color.menuBg,
                itemSelectedBg: color.menuBg,
                itemSelectedColor: color.menuText,
                darkItemHoverBg: neutral.dark.selectActiveBg,
                darkItemSelectedBg: neutral.dark.menuBg,
                darkItemSelectedColor: neutral.dark.menuText,
            },
            Select: {
                ...(dark && { selectorBg: "#2b2b2b", hoverBorderColor: "#686868", activeBorderColor: "#929292" }),
                optionActiveBg: color.selectActiveBg,
                optionSelectedBg: color.selectSelectedBg,
                optionSelectedColor: color.selectText,
            },
            Table: {
                ...(dark && { headerBg: "#2b2b2b", rowHoverBg: color.selectActiveBg }),
                rowSelectedBg: color.tableSelectedBg,
                rowSelectedHoverBg: color.tableSelectedHoverBg,
            },
            ...(workspace && {
                Input: { colorBgContainer: workspace.node.fill, hoverBorderColor: workspace.node.activeStroke, activeBorderColor: workspace.node.activeStroke },
                InputNumber: { colorBgContainer: workspace.node.fill, hoverBorderColor: workspace.node.activeStroke, activeBorderColor: workspace.node.activeStroke },
                Select: { selectorBg: workspace.node.fill, optionActiveBg: workspace.node.fill, optionSelectedBg: workspace.toolbar.activeBg, optionSelectedColor: workspace.toolbar.activeText },
                Menu: { itemHoverBg: workspace.node.fill, itemSelectedBg: workspace.toolbar.activeBg, itemSelectedColor: workspace.toolbar.activeText },
                Button: { primaryShadow: "none", defaultHoverBg: workspace.node.fill, defaultHoverBorderColor: workspace.node.activeStroke, defaultHoverColor: workspace.node.activeStroke },
            }),
        },
    };
}
