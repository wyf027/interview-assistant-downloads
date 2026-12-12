// Web Speech reports text boundaries on some voices, but never exposes PCM or a duration.
export function createSpeech(notify, host = window) {
    const synth = host.speechSynthesis;
    let current = null;
    let paused = false;
    let progress = null;
    const emit = phase => notify({ phase, progress });

    function cancel() {
        if (!current) return;
        current = null; // cancel() can synchronously dispatch an error for the previous item.
        synth.cancel();
        if (paused || synth.paused) synth.resume();
        paused = false;
    }

    function play(text, rate) {
        cancel();
        progress = null;
        if (!synth || !host.SpeechSynthesisUtterance) return emit('unavailable');
        try {
            const item = new host.SpeechSynthesisUtterance(text);
            item.lang = 'zh-CN';
            item.rate = rate;
            const voice = synth.getVoices().find(v => v.localService && /^zh[-_]CN$/i.test(v.lang));
            if (voice) item.voice = voice;
            item.onboundary = ({ charIndex }) => {
                if (current !== item || paused || !(charIndex > 0 && charIndex <= text.length)) return;
                progress = charIndex / text.length;
                emit('playing');
            };
            const finish = phase => {
                if (current !== item) return;
                current = null;
                paused = false;
                progress = phase === 'finished' ? 1 : null;
                emit(phase);
            };
            item.onend = () => finish('finished');
            item.onerror = () => finish('failed');
            current = item;
            emit('playing');
            synth.speak(item);
        } catch {
            current = null;
            emit('failed');
        }
    }

    return {
        play, cancel,
        stop(phase = 'stopped') {
            cancel();
            progress = null;
            emit(phase);
        },
        toggle() {
            if (!current) return;
            if (paused) synth.resume();
            else synth.pause();
            if (!current) return;
            paused = !paused;
            emit(paused ? 'paused' : 'playing');
        }
    };
}

const icons = {
    play: 'M7 4 20 12 7 20Z',
    pause: 'M6 4H10V20H6Z M14 4H18V20H14Z',
    stop: 'M5 5H19V19H5Z',
    previous: 'M4 5H6V19H4Z M19 5 8 12 19 19Z',
    next: 'M20 5H18V19H20Z M5 5 16 12 5 19Z',
};
const labels = {
    zh: { play: '朗读', pause: '暂停', resume: '继续', paused: '已暂停', previous: '上一题', next: '下一题', rate: '朗读速度', topics: n => n + ' 个主题' },
    en: { play: 'Play', pause: 'Pause', resume: 'Resume', paused: 'Paused', previous: 'Previous', next: 'Next', rate: 'Playback speed', topics: n => n + ' topics' }
};

export function createInterviewBank(React, useT, roles, sources) {
    const { createElement: h, useEffect, useState, useRef } = React;
    const byId = new Map(sources.map(s => [s.id, s]));
    const icon = name => h('svg', { viewBox: '0 0 24 24', width: 19, height: 19, fill: 'currentColor', 'aria-hidden': true },
        h('path', { d: icons[name] }));
    const lines = h('svg', { className: 'qb-lines', viewBox: '0 0 320 100', 'aria-hidden': true },
        Array.from({ length: 36 }, (_, i) => h('path', {
            key: i, fill: 'none', stroke: 'currentColor', opacity: .22 + i / 80,
            d: 'M0 57 C60 ' + (99-i*2) + ' 81 ' + (12+i*3) + ' 132 52 S192 ' + (130-i*4) + ' 235 48 S280 ' + (i*3-14) + ' 327 52'
        })));

    function Wave({ phase, progress }) {
        return h('div', { className: 'qb-wave', 'aria-hidden': true },
            Array.from({ length: 64 }, (_, i) => h('i', {
                key: i, className: progress > i / 64 ? 'read' : '',
                style: { height: (16 + 82 * Math.abs(Math.sin(i * .21) * Math.cos(i * .81))) + '%',
                    animationDelay: -(i % 11) * .08 + 's',
                    animationPlayState: phase === 'paused' ? 'paused' : 'running' }
            })));
    }

    return function InterviewBank() {
        const { uiLang, interviewBank: t } = useT();
        const l = labels[uiLang] || labels.zh;
        const [roleIndex, setRole] = useState(0);
        const [topics, setTopics] = useState({});
        const [index, setIndex] = useState(0);
        const [rate, setRate] = useState(1);
        const [failed, setFailed] = useState(false);
        const [state, setState] = useState({ phase: 'idle', progress: null });
        const [player] = useState(() => createSpeech(setState));
        const [narrow] = useState(() => window.matchMedia('(max-width: 740px)'));
        const horizontal = React.useSyncExternalStore(
            callback => {
                narrow.addEventListener('change', callback);
                return () => narrow.removeEventListener('change', callback);
            }, () => narrow.matches);
        const list = useRef(null);
        useEffect(() => player.cancel, [player]);
        const role = roles[roleIndex];
        const groups = [...new Set(role.questions.map(q => q.group))];
        const topic = topics[role.id] ?? groups[0];
        const questions = role.questions.filter(q => q.group === topic);
        const selected = questions[index];
        const active = state.phase === 'playing' || state.phase === 'paused';
        const action = !active ? 'play' : state.phase === 'paused' ? 'resume' : 'pause';
        const status = state.phase === 'paused' ? l.paused : state.phase === 'playing' ? t.playing(selected.title) : t[state.phase];

        useEffect(() => {
            const box = list.current;
            const row = box.children[index];
            if (row.offsetTop < box.scrollTop || row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight) {
                box.scrollTop = row.offsetTop;
            }
        }, [role, topic, index]);

        function reset() {
            player.stop('idle');
            setIndex(0);
            setFailed(false);
            list.current.scrollTop = 0;
        }
        function selectRole(i) {
            if (i === roleIndex) return;
            reset();
            setRole(i);
        }
        function onTabKey(e) {
            const moves = { ArrowDown: 1, ArrowRight: 1, ArrowLeft: -1, ArrowUp: -1 };
            let i;
            if (e.key === 'Home') i = 0;
            else if (e.key === 'End') i = roles.length - 1;
            else if (moves[e.key]) i = (roleIndex + moves[e.key] + roles.length) % roles.length;
            else return;
            e.preventDefault();
            selectRole(i);
            e.currentTarget.children[i].focus();
        }
        function choose(i) {
            if (i === index && active) return player.toggle();
            setIndex(i);
            player.play(questions[i].text, rate);
        }
        function sourceLink(s, detail = false) {
            const open = async e => {
                e.preventDefault();
                setFailed(!await window.mc.openExternal(s.url).catch(() => false));
            };
            return h('a', { href: s.url, title: s.name, 'aria-label': t.sourceLabel(s.number, s.name),
                onClick: open, onAuxClick: e => { if (e.button === 1) void open(e); } },
                (detail ? s.number + ' ' + s.name : t.sourceNumber(s.number)) + ' ↗');
        }
        const controls = (name, onClick, disabled = false) => {
            const label = name === 'stop' ? t.stop : l[name];
            return h('button', { type: 'button', 'aria-label': label, title: label, onClick, disabled,
                className: name === action ? 'qb-main' : undefined }, icon(name === 'resume' ? 'play' : name));
        };

        const sidebar = h('aside', null,
            h('div', { className: 'qb-brand' },
                h('span', { 'aria-hidden': true }, [9, 18, 26, 18, 9].map((height, i) => h('i', { key: i, style: { height } }))), t.title),
            h('div', { className: 'qb-caption' }, t.roles),
            h('div', { role: 'tablist', 'aria-label': t.roles, 'aria-orientation': horizontal ? 'horizontal' : 'vertical', onKeyDown: onTabKey },
                roles.map((r, i) => h('button', { key: r.id, role: 'tab', id: 'interview-tab-' + r.id,
                    'aria-selected': roleIndex === i, tabIndex: roleIndex === i ? 0 : -1,
                    'aria-controls': 'interview-role-panel', onClick: () => selectRole(i) }, r.name))));

        const heading = h('div', { className: 'qb-heading' }, lines,
            h('h1', { id: 'interview-bank-title' }, role.name),
            h('p', null, l.topics(groups.length), '  ·  ', t.count(role.questions.length)));
        const filters = h('div', { className: 'qb-filters', role: 'group', 'aria-label': t.categories },
            groups.map(group => h('button', { key: group, 'aria-pressed': group === topic, onClick: () => {
                if (group === topic) return;
                reset();
                setTopics({ ...topics, [role.id]: group });
            } }, group)));
        const rows = questions.map((q, i) => h('li', { key: q.title, className: i === index ? 'qb-selected' : '' },
            h('button', { className: 'qb-question', onClick: () => choose(i), 'aria-pressed': i === index && active },
                h('span', { className: 'qb-num', 'aria-hidden': true }, i === index ?
                    icon(action === 'pause' ? 'pause' : 'play') : String(i + 1).padStart(2, '0')),
                h('span', null, h('strong', null, q.title), h('span', { className: 'qb-text' }, q.text))),
            sourceLink(byId.get(q.source))));
        const details = h('details', { key: role.id },
            h('summary', null, t.sources),
            sources.filter(s => role.questions.some(q => q.source === s.id))
                .map(s => h('div', { key: s.id }, sourceLink(s, true))));

        const dock = h('div', { className: 'qb-dock', role: 'group', 'aria-label': t.playback, 'data-phase': state.phase },
            h('div', { className: 'qb-info' }, h('strong', null, selected.title),
                h('span', { role: 'status' }, status)),
            h(Wave, state),
            h('div', { className: 'qb-controls' },
                controls('previous', () => choose(index - 1), index === 0),
                controls(action, () => choose(index)),
                controls('next', () => choose(index + 1), index === questions.length - 1),
                controls('stop', () => player.stop(), !active),
                h('select', { 'aria-label': l.rate, title: l.rate, value: rate, onChange: e => {
                    const speed = Number(e.target.value);
                    setRate(speed);
                    if (active) player.stop();
                    if (state.phase === 'playing') player.play(selected.text, speed);
                } }, [.75, 1, 1.25, 1.5].map(n => h('option', { key: n, value: n }, n + '×')))));

        return h('section', { className: 'qb', id: 'interview-bank', 'aria-label': t.title },
            sidebar, h('div', { id: 'interview-role-panel', role: 'tabpanel', 'aria-labelledby': 'interview-tab-' + role.id },
                heading, filters,
                failed && h('p', { role: 'alert' }, t.linkFailed),
                h('ul', { ref: list, 'aria-label': t.title }, rows, h('li', { className: 'qb-details' }, details)),
                dock));
    };
}
