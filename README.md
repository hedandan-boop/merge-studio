# 合成物设计平台 (Merge Studio)

面向游戏美术团队的 AI 辅助设计工具，专为 Merge 类休闲游戏的合成物图标设计而打造。

## 功能

- **主题配置**：项目管理、链条结构定义
- **链路规划**：AI 反推元素、自动配色、提示词丰富、一键生图
- **草图调整**：多版本预览、拖拽排序、右键再生成、导出 PNG/JPG/PSD
- **全局撤回/重做**：Ctrl+Z / Ctrl+Y，30 步历史

## 快速开始

```bash
npm install
cp .env.example .env  # 填写 API Key
npm run dev
```

局域网访问：
```bash
npx next dev -H 0.0.0.0 -p 3000
```

## 环境变量

- `DAVINCI_API_KEY` — DaVinci 图像服务 API Key
- `GEMINI_API_KEY` — Gemini 模型 API Key
- `LOCAL_IMAGE_BASE_URL` — 图像服务地址

## 技术栈

- Next.js 14 + React 18 + TypeScript
- Tailwind CSS + OKLCH 色彩系统
- Gemini 2.5 Pro（文本分析、配色、提示词）
- DaVinci Nano Pro（2K 图标生成）
- ag-psd（PSD 分层导出）
