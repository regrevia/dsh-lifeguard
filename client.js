/**
 * 客户端：输入框旁一个内存环，点开是构成表。
 * 数据来自插件自己的两个只读地址，读数不占提示词。环一直转，表只在打开时拉。
 */
window.__ModuleLoader__.load({
  id: 'dsh-lifeguard',
  factory(load) {
    const React = load('react');
    /* 面板挂到 body：输入框那一层带 transform 时，fixed 会改成相对它定位，窄窗里整块往右偏。 */
    const ReactDOM = (() => {
      try {
        return load('react-dom');
      } catch {
        return null;
      }
    })();
    const h = React.createElement;
    const POLL_MS = 5000;
    const SIZE = 14;
    const STROKE = 2;
    const RADIUS = (SIZE - STROKE) / 2;
    const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
    const DANGER = 85;
    const WARN = 70;
    const RED = '#e5484d';
    const AMBER = '#d9930d';
    /* 感叹号字号，只给字形用。 */
    const MARK_FONT = 8;
    const PANEL_WIDTH = 344;
    const MARGIN = 8;
    /* 状态词说人话；认不出的不写。 */
    const STATUS = { running: '运行中', stopping: '正在停', finished: '已结束', failed: '已失败', killed: '已终止', stopped: '已停止' };
    const FONT = 12;
    /* 状态条那一档：与核心状态条的字号一致（13px - 1px）。 */
    const BADGE_FONT = 'calc(var(--dsh-content-font-size-secondary, 13px) - 1px)';
    const TITLE_FONT = 14;

    function colorOf(pct) {
      if (pct >= DANGER) return RED;
      if (pct >= WARN) return AMBER;
      return 'currentColor';
    }

    function colorFor(pct) {
      if (pct >= DANGER) return RED;
      if (pct >= WARN) return AMBER;
      return 'var(--dsw-alias-label-tertiary, currentColor)';
    }

    /* 字节换算只做一次，界面上不出现原始字节。 */
    function mb(bytes) {
      const value = (Number(bytes) || 0) / (1024 * 1024);
      return value >= 1000 ? `${(value / 1024).toFixed(1)} GB` : `${Math.round(value)} MB`;
    }

    function Ring(props) {
      const pct = Math.max(0, Math.min(100, props.pct));
      /* 告警线由后端给：两端用同一把尺子，没给才退回本地的 70/85。 */
      const danger = typeof props.danger === 'boolean' ? props.danger : pct >= DANGER;
      const warn = typeof props.warn === 'boolean' ? props.warn : pct >= WARN;
      const color = danger ? RED : warn ? AMBER : 'currentColor';
      /* 越松越淡，接近告警才回实色。 */
      const weight = danger ? 1 : warn ? 0.8 : pct >= 50 ? 0.5 : 0.32;
      const arc = h('circle', { key: 'arc', cx: SIZE / 2, cy: SIZE / 2, r: RADIUS, fill: 'none', stroke: color, strokeWidth: STROKE, strokeLinecap: 'round', strokeDasharray: CIRCUMFERENCE, strokeDashoffset: CIRCUMFERENCE * (1 - pct / 100), opacity: weight, transform: `rotate(-90 ${SIZE / 2} ${SIZE / 2})` });
      const track = h('circle', { key: 'track', cx: SIZE / 2, cy: SIZE / 2, r: RADIUS, fill: 'none', stroke: 'currentColor', strokeWidth: STROKE, opacity: 0.22 });
      const parts = [track, arc];
      /* 字号 9、抬半像素：感叹号才不压到圈线。 */
      if (danger) parts.push(h('text', { key: 'mark', x: SIZE / 2, y: SIZE / 2 - 0.5, textAnchor: 'middle', dominantBaseline: 'central', fontSize: MARK_FONT, fontWeight: 800, fill: color }, '!'));
      return h('svg', { width: SIZE, height: SIZE, viewBox: `0 0 ${SIZE} ${SIZE}`, 'aria-hidden': true, style: { display: 'block', flex: 'none' } }, parts);
    }

    /* 一条占比：名字左、体积与百分比右对齐两列，细条在下面。 */
    function ShareRow(props) {
      const { name, share, detail, value, onClick, expanded, muted } = props;
      /* 三列栅格：名字占满，后两列定宽，跨行数字才对齐。 */
      const headStyle = { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 58px 34px', columnGap: 10, alignItems: 'baseline' };
      const nameStyle = { fontSize: FONT, lineHeight: '18px', color: 'var(--dsw-alias-label-primary, inherit)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', opacity: muted ? 0.6 : 1 };
      const numStyle = { fontSize: FONT, lineHeight: '18px', fontVariantNumeric: 'tabular-nums', textAlign: 'right' };
      const valueStyle = Object.assign({}, numStyle, { color: 'var(--dsw-alias-label-secondary, inherit)' });
      const shareStyle = Object.assign({}, numStyle, { color: 'var(--dsw-alias-label-tertiary, inherit)' });
      const head = h('div', { style: headStyle }, h('span', { style: nameStyle, title: name }, name), h('span', { style: valueStyle }, detail), h('span', { style: shareStyle }, value));
      const barStyle = { marginTop: 5, height: 3, borderRadius: 2, background: 'var(--dsw-alias-fill-l2, rgba(128,128,128,0.22))', overflow: 'hidden' };
      const fillStyle = { width: `${Math.max(1, Math.min(100, share))}%`, height: '100%', borderRadius: 2, background: colorFor(share) };
      const body = [head, h('div', { style: barStyle }, h('div', { style: fillStyle }))];
      const style = { display: 'block', boxSizing: 'border-box', width: '100%', padding: '6px 8px', margin: 0, border: 0, borderRadius: 'var(--dsw-radius-sm, 6px)', background: expanded ? 'var(--dsw-alias-fill-l2, rgba(128,128,128,0.14))' : 'transparent', textAlign: 'left', font: 'inherit', cursor: onClick ? 'pointer' : 'default' };
      return onClick ? h('button', { type: 'button', onClick, 'aria-expanded': Boolean(expanded), style }, body) : h('div', { style }, body);
    }

    function JobLine(props) {
      const job = props.job;
      /* 运行中是默认态，不占字；只在别处时给状态，后面跟输出体积。 */
      const status = job.status === 'running' ? '' : STATUS[job.status] || '';
      const bits = [status, job.retained ? `输出 ${mb(job.retained)}` : ''].filter(Boolean).join(' · ');
      const lineStyle = { display: 'flex', alignItems: 'baseline', gap: 8, padding: '4px 8px 4px 16px', fontSize: FONT, lineHeight: 1.5 };
      const labelStyle = { flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--dsw-alias-label-secondary, inherit)' };
      const bitsStyle = { flex: 'none', color: 'var(--dsw-alias-label-tertiary, inherit)', fontVariantNumeric: 'tabular-nums' };
      return h('div', { style: lineStyle }, h('span', { style: labelStyle }, job.label), h('span', { style: bitsStyle }, bits));
    }

    function Panel(props) {
      const { state, breakdown, open, anchor, onClose } = props;
      const [at, setAt] = React.useState(null);
      const [expandedId, setExpandedId] = React.useState('');
      const totalMB = breakdown && Number.isFinite(breakdown.estimatedMB) ? breakdown.estimatedMB : 0;
      const sessions = breakdown && Array.isArray(breakdown.sessions) ? breakdown.sessions : [];

      /* 锚在圈上方：不让面板飞出屏幕，也不跟着滚动漂。 */
      const place = () => {
        const rect = anchor || { left: 16, top: window.innerHeight - 64 };
        const width = Math.min(PANEL_WIDTH, window.innerWidth - MARGIN * 2);
        const left = Math.max(MARGIN, Math.min(rect.left, window.innerWidth - width - MARGIN));
        return { position: 'fixed', left, bottom: Math.max(MARGIN, window.innerHeight - rect.top + 8), width, zIndex: 100 };
      };
      const [pos, setPos] = React.useState(place);
      /* 窗口变窄要重算：开面板时算一次，之后跟着视口大小走（分栏、窗口缩放都会触发）。 */
      React.useEffect(() => {
        const sync = () => setPos(place());
        sync();
        window.addEventListener('resize', sync);
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(sync) : null;
        if (observer) observer.observe(document.documentElement);
        return () => {
          window.removeEventListener('resize', sync);
          if (observer) observer.disconnect();
        };
      }, [anchor]);

      React.useEffect(() => {
        const element = at;
        function away(event) {
          if (element && element.contains(event.target)) return;
          onClose();
        }
        function escape(event) {
          if (event.key === 'Escape') onClose();
        }
        document.addEventListener('mousedown', away, true);
        document.addEventListener('keydown', escape, true);
        return () => {
          document.removeEventListener('mousedown', away, true);
          document.removeEventListener('keydown', escape, true);
        };
      }, [at, onClose]);

      const rows = sessions.map((session) => {
        const share = totalMB > 0 ? (session.estimateMB / totalMB) * 100 : 0;
        const name = session.title || session.project || session.id.slice(0, 8);
        /* 体积右列；多久没动只在悬停时给，不占一行。 */
        const detail = `${session.estimateMB} MB`;
        const expanded = expandedId === session.id;
        const clickable = session.jobs && session.jobs.length > 0;
        const element = h(ShareRow, { key: session.id, name, share, detail, value: `${Math.round(share)}%`, onClick: clickable ? () => setExpandedId(expanded ? '' : session.id) : undefined, expanded });
        if (!expanded) return element;
        return h(React.Fragment, { key: session.id }, element, session.jobs.map((job, index) => h(JobLine, { key: `${session.id}:${index}`, job })));
      });

      const headStyle = { padding: '10px 12px 6px' };
      const rowStyle = { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', columnGap: 10, alignItems: 'baseline' };
      const titleStyle = { fontSize: TITLE_FONT, fontWeight: 600, lineHeight: '20px', color: 'var(--dsw-alias-label-primary, inherit)' };
      const figureStyle = { fontSize: FONT, lineHeight: '18px', fontVariantNumeric: 'tabular-nums', textAlign: 'right', color: 'var(--dsw-alias-label-secondary, inherit)' };
      const noteStyle = { marginTop: 2, fontSize: FONT, lineHeight: '18px', color: 'var(--dsw-alias-label-tertiary, inherit)' };
      const heapMB = Number(state?.heapMB) || 0;
      const wallMB = Number(state?.wallMB) || 0;
      const trend = Number(state?.trendMBPerMin) || 0;
      const etaMin = trend > 0 && wallMB > heapMB ? Math.ceil((wallMB - heapMB) / trend) : 0;
      /* 只在有读数时给一行：上次崩溃与增速各占一行，能省的全砍掉。 */
      const notes = [];
      if (!sessions.length) notes.push('读数还没到');
      /* 只有真会到满时才提增速，单说速率不改变下一步。 */
      if (etaMin > 0 && etaMin <= 60) notes.push(`约 ${etaMin} 分钟后到满`);
      const head = h('div', { style: headStyle },
        h('div', { style: rowStyle }, h('span', { style: titleStyle }, '内存构成'), h('span', { style: figureStyle }, [h('span', { key: 'h' }, `${heapMB} MB`), wallMB > heapMB ? h('span', { key: 'w', style: { color: 'var(--dsw-alias-label-tertiary, inherit)' } }, ` / ${wallMB} MB`) : null])),
        notes.length ? h('div', { style: noteStyle }, notes.map((line, index) => h('div', { key: index }, line))) : null,
      );
      const list = sessions.length ? h('div', { style: { maxHeight: 'min(420px, 60vh)', overflowY: 'auto', padding: '0 4px 6px' } }, rows) : null;
      const foot = sessions.length && breakdown.staleCount ? h('div', { style: { padding: '2px 12px 10px', fontSize: FONT, lineHeight: '18px', color: 'var(--dsw-alias-label-tertiary, inherit)' } }, `${breakdown.staleCount} 个会话未加载`) : null;

      /* border-box：宽度算式里的 PANEL_WIDTH 才算得准，边框不再额外吃 2px。 */
      const panelStyle = Object.assign({ boxSizing: 'border-box' }, pos, { maxHeight: 'min(520px, 80vh)', overflow: 'hidden', display: 'flex', flexDirection: 'column', background: 'var(--dsw-alias-specific-menu, var(--dsw-alias-fill-l1, Canvas))', border: '1px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.2))', borderRadius: 'var(--dsw-radius-md, 10px)', boxShadow: 'var(--dsw-elevation-prominent, 0 8px 28px rgba(0,0,0,0.28))', opacity: open ? 1 : 0, transition: 'opacity 120ms ease' });
      const panel = h('div', { ref: (node) => setAt(node), role: 'dialog', 'aria-label': '内存构成', style: panelStyle }, head, list, foot);
      return ReactDOM && typeof ReactDOM.createPortal === 'function' && typeof document !== 'undefined' && document.body
        ? ReactDOM.createPortal(panel, document.body)
        : panel;
    }

    function Health() {
      const [state, setState] = React.useState(null);
      const [breakdown, setBreakdown] = React.useState(null);
      const [open, setOpen] = React.useState(false);
      const [anchor, setAnchor] = React.useState(null);
      const button = React.useRef(null);

      /* 环的读数：五秒一次，失败保留上一次，不清屏。 */
      React.useEffect(() => {
        let alive = true;
        const pull = () => {
          Promise.resolve()
            .then(() => fetch('/lifeguard/health', { cache: 'no-store' }))
            .then((response) => (response.ok ? response.json() : null))
            .then((payload) => {
              if (alive && payload && payload.enabled) setState(payload);
            })
            .catch(() => {
              /* 没挂上就保持原样：消失的指示器分不出「没事」和「坏了」 */
            });
        };
        pull();
        const timer = setInterval(pull, POLL_MS);
        return () => {
          alive = false;
          clearInterval(timer);
        };
      }, []);

      /* 构成只在打开时拉。 */
      React.useEffect(() => {
        if (!open) return undefined;
        let alive = true;
        const pull = () => {
          Promise.resolve()
            .then(() => fetch('/lifeguard/memory', { cache: 'no-store' }))
            .then((response) => (response.ok ? response.json() : null))
            .then((payload) => {
              if (alive && payload && payload.enabled) setBreakdown(payload);
            })
            .catch(() => {
              /* 拿不到就保持上一次的构成 */
            });
        };
        pull();
        const timer = setInterval(pull, POLL_MS);
        return () => {
          alive = false;
          clearInterval(timer);
        };
      }, [open]);

      const known = Boolean(state) && Number.isFinite(state.pct);
      const pct = known ? state.pct : 0;
      const heapMB = known ? Number(state.heapMB) || 0 : 0;
      const warnMB = known ? Number(state.warnMB) || 0 : 0;
      const criticalMB = known ? Number(state.criticalMB) || 0 : 0;
      /* 红黄线以后端为准；老版本没这两个字段时退回百分比。 */
      const danger = known && (criticalMB > 0 ? heapMB >= criticalMB : pct >= DANGER);
      const warn = known && (warnMB > 0 ? heapMB >= warnMB : pct >= WARN);
      const color = danger ? RED : warn ? AMBER : 'inherit';
      /* 数字跟着环一起退：低压淡，接近上限才实。 */
      const readout = !known ? 0.5 : danger ? 1 : warn ? 0.8 : pct >= 50 ? 0.6 : 0.42;
      const toggle = () => {
        const rect = button.current ? button.current.getBoundingClientRect() : null;
        setAnchor(rect ? { left: rect.left, top: rect.top } : null);
        setOpen((was) => !was);
      };

      /* 字号、行高、环径对齐旁边核心状态条。 */
      const triggerStyle = { font: 'inherit', position: 'relative', display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: BADGE_FONT, lineHeight: '20px', color, whiteSpace: 'nowrap', userSelect: 'none', opacity: known ? 1 : 0.5, cursor: 'pointer', padding: 0, margin: 0, border: 0, background: 'transparent' };
      const label = known ? `内存占用 ${state.heapMB}/${state.wallMB} MB，点开看构成` : '内存读数还没到';
      return h(React.Fragment, null,
        h('button', { ref: button, type: 'button', onClick: toggle, 'aria-haspopup': 'dialog', 'aria-expanded': open, 'aria-label': label, style: triggerStyle },
          h('span', { style: { opacity: 0.66 } }, '内存'),
          h(Ring, { pct, danger, warn }),
          h('span', { style: { fontVariantNumeric: 'tabular-nums', opacity: readout } }, known ? `${pct}%` : '–'),
        ),
        open && known ? h(Panel, { state, breakdown, open, anchor, onClose: () => setOpen(false) }) : null,
      );
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.composer.dock', () =>
          ctx.slots.register({ name: 'conversation.composer.dock', id: 'lifeguard-health', order: 40 }, Health),
        );
      },
    };
  },
});
