"use client";

import { useMemo, useState } from "react";
import { useMergeStudio } from "./context";

function getStatusLabel(status: "info" | "running" | "success" | "error") {
  if (status === "running") return "进行中";
  if (status === "success") return "已完成";
  if (status === "error") return "失败";
  return "记录";
}

function getStatusStyle(status: "info" | "running" | "success" | "error"): React.CSSProperties {
  if (status === "running") return { background: "var(--accent-subtle)", color: "var(--accent)" };
  if (status === "success") return { background: "var(--secondary-subtle)", color: "var(--secondary)" };
  if (status === "error") return { background: "var(--danger-subtle)", color: "var(--danger)" };
  return { background: "var(--surface)", color: "var(--mute)" };
}

export function RuntimeActivityPanel() {
  const { activityLogs, clearActivityLogs } = useMergeStudio();
  const hasLogs = activityLogs.length > 0;
  const title = useMemo(() => `后台运行 (${activityLogs.length})`, [activityLogs.length]);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [collapsed, setCollapsed] = useState(true);

  return (
    <aside
      className="sticky top-0 hidden xl:block"
      style={{
        height: "calc(100vh - 2.5rem)",
        width: collapsed ? "48px" : "340px",
        flexShrink: 0,
        background: "var(--surface-raised)",
        borderRadius: "var(--radius-xl)",
        boxShadow: "0 2px 8px -2px hsl(var(--shadow-color) / 0.08)",
        overflow: "hidden",
        transition: "width 0.25s cubic-bezier(0.16, 1, 0.3, 1)",
      }}
    >
      {collapsed ? (
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          title="展开后台运行"
          style={{
            width: "100%",
            height: "100%",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            paddingTop: "16px",
            gap: "8px",
            background: "transparent",
            border: "none",
            cursor: "pointer",
          }}
        >
          <span style={{ fontSize: "18px" }}>◂</span>
          <span
            style={{
              writingMode: "vertical-rl",
              fontSize: "11px",
              fontWeight: 700,
              color: "var(--mute)",
              letterSpacing: "0.05em",
            }}
          >
            {title}
          </span>
        </button>
      ) : (
        <div className="flex h-full flex-col">
          <div style={{ borderBottom: "1px solid var(--border)", padding: "14px 16px" }}>
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setCollapsed(true)}
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: "var(--radius-sm)",
                  background: "var(--surface)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: "14px",
                  color: "var(--mute)",
                  border: "none",
                  cursor: "pointer",
                  flexShrink: 0,
                }}
                title="收起"
              >
                ▸
              </button>
              <p className="flex-1 text-sm font-bold" style={{ color: "var(--ink)" }}>{title}</p>
              <button
                type="button"
                onClick={clearActivityLogs}
                disabled={!hasLogs}
                className="text-xs font-medium transition-opacity disabled:opacity-30"
                style={{
                  padding: "4px 10px",
                  borderRadius: "var(--radius-full)",
                  background: "var(--surface)",
                  color: "var(--mute)",
                }}
              >
                清空
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3">
            {!hasLogs && (
              <div
                className="text-sm leading-6"
                style={{
                  padding: "16px",
                  borderRadius: "var(--radius-lg)",
                  border: "2px dashed var(--border)",
                  color: "var(--mute)",
                }}
              >
                这里会实时显示后台动作。
              </div>
            )}

            {activityLogs.map((log, index) => {
              const expanded = expandedIds[log.id] ?? index === 0;
              return (
                <div
                  key={log.id}
                  className="animate-fade-in-up"
                  style={{
                    padding: "12px",
                    borderRadius: "var(--radius-md)",
                    background: "var(--surface)",
                    animationDelay: `${index * 50}ms`,
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[13px] font-semibold" style={{ color: "var(--ink)" }}>{log.title}</p>
                      <p className="mt-0.5 text-[11px]" style={{ color: "var(--mute)" }}>
                        {new Date(log.updatedAt).toLocaleTimeString("zh-CN", { hour12: false })}
                        {log.chainName ? ` · ${log.chainName}` : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span
                        className="text-[10px] font-bold"
                        style={{
                          ...getStatusStyle(log.status),
                          padding: "2px 8px",
                          borderRadius: "var(--radius-full)",
                        }}
                      >
                        {getStatusLabel(log.status)}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedIds((prev) => ({ ...prev, [log.id]: !expanded }))
                        }
                        className="text-[10px] font-medium"
                        style={{
                          padding: "2px 8px",
                          borderRadius: "var(--radius-full)",
                          background: "var(--surface-raised)",
                          color: "var(--mute)",
                        }}
                      >
                        {expanded ? "收起" : "展开"}
                      </button>
                    </div>
                  </div>

                  {log.summary && (
                    <p className="mt-2 text-[12px] leading-5" style={{ color: "var(--ink-secondary)" }}>
                      {log.summary}
                    </p>
                  )}

                  {expanded && (
                    <>
                      {(log.model || log.endpoint) && (
                        <div className="mt-2 flex flex-wrap gap-1 text-[10px]">
                          {log.model && (
                            <span
                              className="font-semibold"
                              style={{
                                padding: "1px 7px",
                                borderRadius: "var(--radius-full)",
                                background: "var(--accent-subtle)",
                                color: "var(--accent)",
                              }}
                            >
                              {log.model}
                            </span>
                          )}
                          {log.endpoint && (
                            <span
                              className="font-semibold"
                              style={{
                                padding: "1px 7px",
                                borderRadius: "var(--radius-full)",
                                background: "var(--secondary-subtle)",
                                color: "var(--secondary)",
                              }}
                            >
                              {log.endpoint}
                            </span>
                          )}
                        </div>
                      )}

                      {log.lines && log.lines.length > 0 && (
                        <div className="mt-2 space-y-0.5 text-[11px] leading-5" style={{ color: "var(--mute)" }}>
                          {log.lines.map((line, lineIndex) => (
                            <p key={`${log.id}_${lineIndex}`}>{line}</p>
                          ))}
                        </div>
                      )}

                      {log.prompt && (
                        <div
                          className="mt-2"
                          style={{
                            padding: "10px",
                            borderRadius: "var(--radius-sm)",
                            background: "var(--surface-raised)",
                          }}
                        >
                          <p className="text-[10px] font-bold" style={{ color: "var(--mute)" }}>提示词</p>
                          <pre
                            className="mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap break-words text-[10px] leading-4"
                            style={{ color: "var(--ink-secondary)" }}
                          >
                            {log.prompt}
                          </pre>
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </aside>
  );
}
