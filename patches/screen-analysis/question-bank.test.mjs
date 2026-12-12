import test from 'node:test';
import assert from 'node:assert/strict';
import { createSpeech } from './question-bank.mjs';

function fixture() {
    const spoken = [];
    const states = [];
    class Utterance {
        constructor(text) { this.text = text; }
    }
    const synth = {
        paused: false,
        getVoices: () => [{ localService: true, lang: 'zh_CN' }],
        speak: item => spoken.push(item),
        cancel() { spoken.at(-1)?.onerror(); },
        pause() { this.paused = true; },
        resume() { this.paused = false; }
    };
    const player = createSpeech(state => states.push(state), {
        speechSynthesis: synth, SpeechSynthesisUtterance: Utterance
    });
    return { player, synth, spoken, states, last: () => states.at(-1) };
}

test('uses local Mandarin, reports actual text position and supports pause/resume', () => {
    const { player, spoken, last, synth } = fixture();
    player.play('关键技术', 1.25);
    const u = spoken[0];
    assert.equal(u.rate, 1.25);
    assert.equal(u.voice.lang, 'zh_CN');
    assert.equal(last().progress, null);
    u.onboundary({ charIndex: 2 });
    assert.equal(last().progress, 0.5);
    player.toggle();
    assert.ok(synth.paused);
    assert.equal(last().phase, 'paused');
    player.toggle();
    assert.equal(last().phase, 'playing');
    assert.equal(spoken.length, 1);
    u.onend();
    assert.deepEqual(last(), { phase: 'finished', progress: 1 });
});

test('switching while paused ignores cancellation and delayed events, stop resets progress', () => {
    const { player, spoken, synth, last } = fixture();
    player.play('上一题', 1);
    player.toggle();
    player.play('新题', 1);
    assert.ok(!synth.paused);
    spoken[0].onboundary({ charIndex: 2 });
    spoken[0].onend();
    assert.deepEqual(last(), { phase: 'playing', progress: null });
    player.stop();
    spoken[1].onerror();
    assert.deepEqual(last(), { phase: 'stopped', progress: null });
});

test('missing system speech, empty voices and playback errors are recoverable', () => {
    createSpeech(s => assert.equal(s.phase, 'unavailable'), {}).play('题', 1);
    const { player, spoken, synth, last } = fixture();
    synth.getVoices = () => [];
    player.play('题', 1);
    assert.equal(spoken[0].lang, 'zh-CN');
    spoken[0].onerror();
    assert.equal(last().phase, 'failed');
    synth.speak = () => { throw Error('failed'); };
    player.play('题', 1);
    assert.equal(last().phase, 'failed');
});

test('unmount cancels playback without publishing further states', () => {
    const { player, spoken, states } = fixture();
    player.play('题', 1);
    const before = states.length;
    player.cancel();
    spoken[0].onend();
    assert.equal(states.length, before);
});
