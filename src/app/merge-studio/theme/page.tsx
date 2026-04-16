"use client";

import { useState } from "react";
import { ProjectManagementPanel } from "../ProjectManagementPanel";
import { useMergeStudio } from "../context";

type DraftKey = "generatorTileCount" | "mainTileCount" | "byproductChainCount";

export default function MergeStudioThemePage() {
  const { project, setProject, syncProjectChains } = useMergeStudio();
  const settings = project.settings;

  const [drafts, setDrafts] = useState<Record<DraftKey, string>>({
    generatorTileCount: String(settings.generatorTileCount),
    mainTileCount: String(settings.mainTileCount),
    byproductChainCount: String(settings.byproductChainCount),
  });

  const handleDraftChange = (key: DraftKey, value: string) => {
    setDrafts((prev) => ({ ...prev, [key]: value }));
  };

  const commitValue = (key: DraftKey, min: number) => {
    const num = Math.max(min, Math.min(20, Number(drafts[key]) || min));
    setDrafts((prev) => ({ ...prev, [key]: String(num) }));
    setProject((prev) => ({
      ...prev,
      settings: { ...prev.settings, [key]: num },
    }));
  };

  const inputStyle: React.CSSProperties = {
    width: "100%",
    padding: "12px 16px",
    borderRadius: "var(--radius-md)",
    border: "1.5px solid var(--border)",
    background: "var(--surface)",
    color: "var(--ink)",
    fontSize: "14px",
    fontWeight: 500,
    transition: "border-color 0.2s, box-shadow 0.2s",
  };

  const labelStyle: React.CSSProperties = {
    fontSize: "13px",
    fontWeight: 600,
    color: "var(--ink-secondary)",
  };

  return (
    <section className="space-y-5">
      <section
        style={{
          padding: "24px",
          borderRadius: "var(--radius-xl)",
          background: "var(--surface-raised)",
          border: "1px solid var(--border)",
          boxShadow: "0 2px 8px -2px hsl(var(--shadow-color) / 0.08)",
        }}
      >
        <h2 className="font-display text-xl font-bold" style={{ color: "var(--ink)" }}>主题配置</h2>
        <p className="mt-2 text-sm leading-6" style={{ color: "var(--mute)" }}>
          定义一个 Merge 项目的基础骨架：总主题、生成器链规模、主产物规模，以及副产物链条数量。
        </p>
      </section>

      <ProjectManagementPanel />

      <section
        style={{
          padding: "24px",
          borderRadius: "var(--radius-xl)",
          background: "var(--surface-raised)",
          border: "1px solid var(--border)",
          boxShadow: "0 2px 8px -2px hsl(var(--shadow-color) / 0.08)",
        }}
      >
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          <label className="space-y-2">
            <span style={labelStyle}>生成器链棋子数</span>
            <input
              type="number"
              min={1}
              max={20}
              value={drafts.generatorTileCount}
              onChange={(e) => handleDraftChange("generatorTileCount", e.target.value)}
              onBlur={() => commitValue("generatorTileCount", 1)}
              style={inputStyle}
            />
          </label>

          <label className="space-y-2">
            <span style={labelStyle}>主产物链棋子数</span>
            <input
              type="number"
              min={1}
              max={20}
              value={drafts.mainTileCount}
              onChange={(e) => handleDraftChange("mainTileCount", e.target.value)}
              onBlur={() => commitValue("mainTileCount", 1)}
              style={inputStyle}
            />
          </label>

          <label className="space-y-2">
            <span style={labelStyle}>副产物链条数量</span>
            <input
              type="number"
              min={1}
              max={20}
              value={drafts.byproductChainCount}
              onChange={(e) => handleDraftChange("byproductChainCount", e.target.value)}
              onBlur={() => commitValue("byproductChainCount", 1)}
              style={inputStyle}
            />
          </label>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={syncProjectChains}
            style={{
              padding: "10px 24px",
              borderRadius: "var(--radius-full)",
              background: "var(--accent)",
              color: "#fff",
              fontSize: "14px",
              fontWeight: 700,
              boxShadow: "0 2px 8px -2px hsl(var(--shadow-color) / 0.15)",
              transition: "transform 0.15s, box-shadow 0.15s, background 0.15s",
            }}
            onMouseEnter={(e) => {
              (e.currentTarget as HTMLElement).style.transform = "translateY(-1px)";
              (e.currentTarget as HTMLElement).style.background = "var(--accent-hover)";
            }}
            onMouseLeave={(e) => {
              (e.currentTarget as HTMLElement).style.transform = "none";
              (e.currentTarget as HTMLElement).style.background = "var(--accent)";
            }}
          >
            应用到项目结构
          </button>
          <p className="text-sm" style={{ color: "var(--mute)" }}>
            修改链条数量后，点击按钮同步生成器链 / 主链 / 副链结构。
          </p>
        </div>
      </section>
    </section>
  );
}
