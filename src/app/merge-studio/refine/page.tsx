export default function MergeStudioRefinePage() {
  return (
    <section className="space-y-6">
      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-xl font-semibold text-slate-900">细化模块</h2>
        <p className="mt-2 text-sm leading-6 text-slate-500">
          当前阶段先预留。后续可以在这里补充高清重绘、批量调色、线稿修正、细节规范化等能力。
        </p>
      </section>

      <section className="rounded-3xl border border-dashed border-slate-300 bg-slate-50 p-8 text-sm leading-7 text-slate-500">
        预留能力建议：
        <br />
        1. 对已选中的单个图标做高清重绘。
        <br />
        2. 根据链条色卡，对整组图标做统一二次调色。
        <br />
        3. 生成最终交付命名规则和导出清单。
      </section>
    </section>
  );
}
