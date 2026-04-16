"use client";

import { useEffect, useMemo, useState } from "react";
import { splitSheetToIcons } from "../split-sheet";

const DEFAULT_SHEET_URL = "/api/generated/imgedit_nanopro_4d9e080d-1775198713535-79le.png";
const DEFAULT_CUTOUT_URL = "/api/generated/cutout-tools_remove-bg_x7bfzevv-1775198737960-gktn.png";

export default function CutPreviewPage() {
  const [sheetUrl, setSheetUrl] = useState(DEFAULT_SHEET_URL);
  const [cutoutUrl, setCutoutUrl] = useState(DEFAULT_CUTOUT_URL);
  const [iconCountText, setIconCountText] = useState("3");
  const [icons, setIcons] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const iconCount = useMemo(() => {
    const parsed = Number(iconCountText);
    return Math.max(1, Math.min(14, Number.isFinite(parsed) ? Math.round(parsed) : 3));
  }, [iconCountText]);

  const activeSource = cutoutUrl.trim() || sheetUrl.trim();

  const runSplit = async () => {
    if (!activeSource) {
      setError("请先填写原图或抠图地址");
      setIcons([]);
      return;
    }

    setLoading(true);
    setError("");
    try {
      const nextIcons = await splitSheetToIcons(activeSource, iconCount);
      setIcons(nextIcons);
      if (nextIcons.length === 0) {
        setError("没有切出可用图标，请检查图片地址或切图输入");
      }
    } catch (err) {
      setIcons([]);
      setError(err instanceof Error ? err.message : "切图失败");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void runSplit();
    // 页面首次进入时自动加载默认测试结果
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <section className="space-y-6">
      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold text-slate-900">切图预览</h2>
            <p className="mt-2 text-sm leading-6 text-slate-500">
              这里会直接调用当前项目的切图逻辑，把整张草图按等级切成单个图标，并横向排成一行。
            </p>
          </div>
          <button
            type="button"
            onClick={() => void runSplit()}
            disabled={loading}
            className="rounded-2xl bg-blue-600 px-4 py-3 text-sm font-medium text-white disabled:opacity-50"
          >
            {loading ? "切图中…" : "重新切图"}
          </button>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 xl:grid-cols-2">
          <label className="space-y-2">
            <span className="text-sm font-medium text-slate-700">原始草图 URL</span>
            <input
              value={sheetUrl}
              onChange={(e) => setSheetUrl(e.target.value)}
              className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm"
            />
          </label>
          <label className="space-y-2">
            <span className="text-sm font-medium text-slate-700">抠图结果 URL</span>
            <input
              value={cutoutUrl}
              onChange={(e) => setCutoutUrl(e.target.value)}
              className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm"
            />
          </label>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-[180px_1fr]">
          <label className="space-y-2">
            <span className="text-sm font-medium text-slate-700">图标数量</span>
            <input
              type="number"
              min={1}
              max={14}
              value={iconCountText}
              onChange={(e) => setIconCountText(e.target.value)}
              className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm"
            />
          </label>
          <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
            当前切图输入：{cutoutUrl.trim() ? "优先使用抠图结果" : "使用原始草图"}。如果你要测试别的案例，直接替换上面的地址即可。
          </div>
        </div>

        {error && <p className="mt-4 text-sm text-red-600">{error}</p>}
      </section>

      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <h3 className="text-lg font-semibold text-slate-900">切图结果</h3>
        <p className="mt-2 text-sm text-slate-500">结果按等级从左到右排列，数量多时可横向滚动查看。</p>
        <div className="mt-5 overflow-x-auto pb-2">
          <div className="flex min-w-max gap-4">
            {icons.length === 0 && !loading && (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-6 py-10 text-sm text-slate-400">
                暂无切图结果
              </div>
            )}
            {icons.map((iconUrl, index) => (
              <div key={`${iconUrl}_${index}`} className="w-[220px] shrink-0 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                <div className="flex h-[180px] items-center justify-center rounded-2xl border border-white bg-white p-3">
                  <img src={iconUrl} alt={`Lv.${index + 1}`} className="max-h-[150px] object-contain" />
                </div>
                <p className="mt-3 text-center text-sm font-medium text-slate-800">Lv.{index + 1}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <h3 className="text-lg font-semibold text-slate-900">原始草图</h3>
          <div className="mt-4 overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 p-3">
            <img src={sheetUrl} alt="原始草图" className="w-full rounded-xl border border-slate-200" />
          </div>
        </div>

        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <h3 className="text-lg font-semibold text-slate-900">抠图结果</h3>
          <div className="mt-4 overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 p-3">
            <img src={cutoutUrl || sheetUrl} alt="抠图结果" className="w-full rounded-xl border border-slate-200" />
          </div>
        </div>
      </section>
    </section>
  );
}
