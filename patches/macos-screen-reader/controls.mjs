const defaults = { background: 0.92, text: 1, passThrough: false };
const settingsKey = 'mac-reader-display-v1';

function loadPreferences() {
    try { return { ...defaults, ...JSON.parse(localStorage.getItem(settingsKey)) }; }
    catch { return defaults; }
}

export function createReaderControls(React, jsx, jsxs) {
    return function ReaderControls({ currentId }) {
        const [view, setView] = React.useState(null);
        const [mode, setMode] = React.useState('configured');
        const [expanded, setExpanded] = React.useState(false);
        const [preferences, setPreferences] = React.useState(loadPreferences);
        const service = window.mc.reader;

        React.useEffect(() => {
            let live = true;
            const off = service.onView(setView);
            void service.getState().then((value) => { if (live && value) setView(value); });
            return () => { live = false; off(); };
        }, [service]);
        React.useEffect(() => {
            service.selectSession(currentId);
        }, [service, currentId]);
        React.useEffect(() => {
            service.setPreferences(preferences);
            try { localStorage.setItem(settingsKey, JSON.stringify(preferences)); } catch { /* preferences reset next time */ }
        }, [service, preferences]);

        const active = view?.phase === 'active';
        const starting = view?.phase === 'starting';
        const busy = active || starting;
        const start = (manual) => void service.start(manual, mode).catch(() => {
            setView({ phase: 'idle', message: '无法启动读屏，请重新打开应用后再试' });
        });
        const slider = (key, label) => jsxs('label', { children: [label, jsx('input', {
            type: 'range', min: '0.2', max: '1', step: '0.02', value: preferences[key],
            onChange: (event) => setPreferences({ ...preferences, [key]: Number(event.target.value) }),
        })] });
        return jsxs('section', { className: 'mac-reader-controls', 'aria-label': '公开模拟题读屏练习', children: [
            jsxs('div', { className: 'mac-reader-actions', children: [
                jsxs('select', { 'aria-label': '读屏作答服务', disabled: busy, value: mode,
                    onChange: (event) => setMode(event.target.value), children: [
                        jsx('option', { value: 'configured', children: '已配置模型' }),
                        jsx('option', { value: 'local', children: '本机 llama.cpp' }),
                    ] }),
                jsx('button', { className: 'btn', type: 'button', disabled: starting,
                    title: '在浏览器的公开模拟题中练习。识别在本机进行，题目文字交给所选模型作答。',
                    onClick: () => active ? void service.stop() : start(false),
                    children: active ? '停止读屏' : starting ? '启动中…' : '自动读屏' }),
                !busy && jsx('button', { className: 'btn', type: 'button', onClick: () => start(true),
                    title: '框选并识别一次当前题目', children: '框选' }),
                jsx('button', { className: 'btn', type: 'button', 'aria-expanded': expanded,
                    onClick: () => setExpanded(!expanded), children: '答案窗设置' }),
            ] }),
            expanded && jsxs('div', { className: 'mac-reader-options', children: [
                slider('background', '背景不透明度'), slider('text', '文字不透明度'),
                jsxs('label', { children: [jsx('input', { type: 'checkbox', checked: preferences.passThrough,
                    onChange: (event) => setPreferences({ ...preferences, passThrough: event.target.checked }) }), '鼠标穿透'] }),
            ] }),
            view?.message && jsx('div', { className: 'mac-reader-status', role: 'status', children: view.message }),
        ] });
    };
}
