"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useMergeStudio } from "./context";

function fmt(ts: number) {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function getProjectSerial(createdAt: number) {
  return String(Math.abs(createdAt) % 1000).padStart(3, "0");
}

function parseThemeFromProjectName(value: string) {
  const trimmed = value.trim();
  const dotIndex = trimmed.indexOf(".");
  if (dotIndex >= 0) {
    const themePart = trimmed.slice(dotIndex + 1).trim();
    return themePart || "";
  }
  return trimmed.replace(/^\d+$/, "").trim();
}

function parseCodeFromProjectName(createdAt: number, value: string) {
  const trimmed = value.trim();
  const match = trimmed.match(/^(\d+)\./);
  return match?.[1] || getProjectSerial(createdAt);
}

function buildProjectName(code: string, theme: string) {
  const cleanCode = code.trim();
  const cleanTheme = theme.trim();
  if (cleanCode && cleanTheme) return `${cleanCode}.${cleanTheme}`;
  if (cleanCode) return `${cleanCode}.`;
  return cleanTheme;
}

export function ProjectManagementPanel() {
  const { project, setProject, resetProject, saveNamedProject, savedProjects, loadNamedProject, deleteNamedProject } =
    useMergeStudio();
  const [projectCode, setProjectCode] = useState(parseCodeFromProjectName(project.createdAt, project.settings.name));
  const [projectTheme, setProjectTheme] = useState(parseThemeFromProjectName(project.settings.name || project.settings.overallTheme));
  const [selectedId, setSelectedId] = useState("");
  const importRef = useRef<HTMLInputElement>(null);
  const defaultCode = getProjectSerial(project.createdAt);
  const isDefaultTheme = !projectTheme.trim() || projectTheme.trim() === "未命名 Merge 项目";
  const isDefaultCode = projectCode.trim() === defaultCode;

  const selectedLabel = useMemo(
    () => savedProjects.find((item) => item.id === selectedId)?.name ?? "",
    [savedProjects, selectedId],
  );

  useEffect(() => {
    setProjectCode(parseCodeFromProjectName(project.createdAt, project.settings.name));
    setProjectTheme(parseThemeFromProjectName(project.settings.name || project.settings.overallTheme));
  }, [project.createdAt, project.settings.name, project.settings.overallTheme]);

  return (
    <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
      <div>
        <h3 className="text-lg font-semibold text-slate-900">项目管理</h3>
        <p className="mt-2 text-sm leading-6 text-slate-500">
          先按本地项目工作，结构已按后续接数据库的方式组织。
          {selectedLabel ? ` 当前选择：${selectedLabel}` : ""}
        </p>
      </div>

      <div className="mt-5 max-w-5xl space-y-3">
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="grid grid-cols-[140px_minmax(0,1fr)] gap-3">
            <input
              value={projectCode}
              onChange={(e) => {
                const nextCode = e.target.value;
                setProjectCode(nextCode);
                setProject((prev) => ({
                  ...prev,
                  settings: {
                    ...prev.settings,
                    name: buildProjectName(nextCode, projectTheme),
                    overallTheme: projectTheme.trim(),
                  },
                }));
              }}
              placeholder={getProjectSerial(project.createdAt)}
              className={`w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm ${
                isDefaultCode && isDefaultTheme ? "text-slate-400" : "text-slate-900"
              }`}
            />
            <input
              value={projectTheme}
              onChange={(e) => {
                const nextTheme = e.target.value;
                setProjectTheme(nextTheme);
                setProject((prev) => ({
                  ...prev,
                  settings: {
                    ...prev.settings,
                    name: buildProjectName(projectCode, nextTheme),
                    overallTheme: nextTheme.trim(),
                  },
                }));
              }}
              placeholder={parseThemeFromProjectName(project.settings.name || project.settings.overallTheme)}
              className={`w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm ${
                isDefaultTheme ? "text-slate-400" : "text-slate-900"
              }`}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => saveNamedProject(project.settings.name || buildProjectName(projectCode, projectTheme))}
              className="rounded-2xl bg-blue-600 px-4 py-3 text-sm font-medium text-white"
            >
              保存项目
            </button>
            <button
              type="button"
              onClick={resetProject}
              className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-700"
            >
              新建项目
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1fr)_320px]">
          <select
            value={selectedId}
            onChange={(e) => setSelectedId(e.target.value)}
            className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm"
          >
            <option value="">选择过往项目</option>
            {savedProjects.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}（{fmt(item.updatedAt)}）
              </option>
            ))}
          </select>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => selectedId && loadNamedProject(selectedId)}
              disabled={!selectedId}
              className="rounded-2xl bg-slate-900 px-4 py-3 text-sm font-medium text-white disabled:opacity-50"
            >
              加载项目
            </button>
            <button
              type="button"
              onClick={() => selectedId && deleteNamedProject(selectedId)}
              disabled={!selectedId}
              className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-600 disabled:opacity-50"
            >
              删除项目
            </button>
          </div>
        </div>

        <div className="flex gap-3">
          <button
            type="button"
            onClick={() => {
              const json = JSON.stringify(project, null, 2);
              const blob = new Blob([json], { type: "application/json" });
              const a = document.createElement("a");
              a.href = URL.createObjectURL(blob);
              a.download = `${project.settings.name || "merge-project"}.json`;
              a.click();
              URL.revokeObjectURL(a.href);
            }}
            className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-700"
          >
            导出项目文件
          </button>
          <button
            type="button"
            onClick={() => importRef.current?.click()}
            className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-700"
          >
            导入项目文件
          </button>
          <input
            ref={importRef}
            type="file"
            accept=".json"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              try {
                const text = await file.text();
                const data = JSON.parse(text);
                if (!data.projectId || !data.settings) {
                  alert("文件格式不正确");
                  return;
                }
                setProject(() => data);
              } catch {
                alert("导入失败，请检查文件格式");
              }
              e.target.value = "";
            }}
          />
        </div>
      </div>
    </section>
  );
}
