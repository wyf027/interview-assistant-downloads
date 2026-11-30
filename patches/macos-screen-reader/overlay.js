const panel = document.querySelector('#panel');
const title = document.querySelector('#title');
const answer = document.querySelector('#answer');
const message = document.querySelector('#message');

document.querySelector('#stop').addEventListener('click', () => void window.reader.stop());
new ResizeObserver(() => window.reader.resize(panel.getBoundingClientRect().height)).observe(panel);
window.reader.onView((view) => {
    title.textContent = view.title || '自动读屏';
    answer.hidden = !view.answer;
    answer.textContent = view.answer || '';
    message.textContent = view.message || '';
    panel.style.setProperty('--panel', view.preferences.background);
    panel.style.setProperty('--text', view.preferences.text);
    document.querySelector('#stop').hidden = view.preferences.passThrough;
});
