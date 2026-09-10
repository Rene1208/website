(function (root, factory) {
    'use strict';
    const api = factory();
    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    } else {
        root.DSBCore = api;
    }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    const PROFILE_VERSIONS = Object.freeze({
        fixed: '1.0.0',
        staircase: '1.0.0',
        one_up_one_down: '1.0.0'
    });
    const SEQUENCE_GENERATOR_ID = 'xmur3-mulberry32-v1';
    const PARALLEL_FORM_SEQUENCE_ID = 'parallel-form-bank-v1';
    const PROTOCOL_FINGERPRINT_SCHEMA_VERSION = '1.1.0';
    const PROTOCOL_FINGERPRINT_ALGORITHM = 'sha256-canonical-json-v1';
    const PROTOCOL_FLOAT_SCALE = 1000000;

    function canonicalJson(value) {
        if (value === null || typeof value !== 'object') {
            return JSON.stringify(value);
        }
        if (Array.isArray(value)) {
            return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
        }
        const entries = Object.keys(value)
            .filter((key) => value[key] !== undefined)
            .sort()
            .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`);
        return `{${entries.join(',')}}`;
    }

    function sha256Hex(value) {
        const constants = new Uint32Array([
            0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5,
            0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
            0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
            0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
            0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
            0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
            0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
            0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
            0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
            0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
            0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3,
            0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
            0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5,
            0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
            0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
            0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
        ]);
        let inputBytes;
        if (
            typeof ArrayBuffer !== 'undefined'
            && value instanceof ArrayBuffer
        ) {
            inputBytes = new Uint8Array(value);
        } else if (
            typeof ArrayBuffer !== 'undefined'
            && typeof ArrayBuffer.isView === 'function'
            && ArrayBuffer.isView(value)
        ) {
            inputBytes = new Uint8Array(
                value.buffer,
                value.byteOffset,
                value.byteLength
            );
        } else {
            inputBytes = new TextEncoder().encode(String(value));
        }
        const bytes = Array.from(inputBytes);
        const bitLength = bytes.length * 8;
        bytes.push(0x80);
        while (bytes.length % 64 !== 56) bytes.push(0);
        const high = Math.floor(bitLength / 0x100000000);
        const low = bitLength >>> 0;
        for (let shift = 24; shift >= 0; shift -= 8) bytes.push((high >>> shift) & 0xff);
        for (let shift = 24; shift >= 0; shift -= 8) bytes.push((low >>> shift) & 0xff);

        const hash = new Uint32Array([
            0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
            0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
        ]);
        const words = new Uint32Array(64);
        const rotateRight = (word, bits) => (word >>> bits) | (word << (32 - bits));
        for (let offset = 0; offset < bytes.length; offset += 64) {
            for (let index = 0; index < 16; index += 1) {
                const byteIndex = offset + index * 4;
                words[index] = (
                    (bytes[byteIndex] << 24)
                    | (bytes[byteIndex + 1] << 16)
                    | (bytes[byteIndex + 2] << 8)
                    | bytes[byteIndex + 3]
                ) >>> 0;
            }
            for (let index = 16; index < 64; index += 1) {
                const x = words[index - 15];
                const y = words[index - 2];
                const sigma0 = rotateRight(x, 7) ^ rotateRight(x, 18) ^ (x >>> 3);
                const sigma1 = rotateRight(y, 17) ^ rotateRight(y, 19) ^ (y >>> 10);
                words[index] = (
                    words[index - 16] + sigma0 + words[index - 7] + sigma1
                ) >>> 0;
            }

            let [a, b, c, d, e, f, g, h] = hash;
            for (let index = 0; index < 64; index += 1) {
                const bigSigma1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
                const choose = (e & f) ^ (~e & g);
                const temporary1 = (h + bigSigma1 + choose + constants[index] + words[index]) >>> 0;
                const bigSigma0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
                const majority = (a & b) ^ (a & c) ^ (b & c);
                const temporary2 = (bigSigma0 + majority) >>> 0;
                h = g;
                g = f;
                f = e;
                e = (d + temporary1) >>> 0;
                d = c;
                c = b;
                b = a;
                a = (temporary1 + temporary2) >>> 0;
            }
            hash[0] = (hash[0] + a) >>> 0;
            hash[1] = (hash[1] + b) >>> 0;
            hash[2] = (hash[2] + c) >>> 0;
            hash[3] = (hash[3] + d) >>> 0;
            hash[4] = (hash[4] + e) >>> 0;
            hash[5] = (hash[5] + f) >>> 0;
            hash[6] = (hash[6] + g) >>> 0;
            hash[7] = (hash[7] + h) >>> 0;
        }
        return Array.from(hash)
            .map((word) => word.toString(16).padStart(8, '0'))
            .join('');
    }

    function protocolFingerprintPayload(config) {
        const optional = (value) => value === undefined || value === '' ? null : value;
        const decimalUnits = (value) => {
            if (value === undefined || value === null || value === '') return null;
            const number = Number(value);
            const scaled = number * PROTOCOL_FLOAT_SCALE;
            const rounded = Math.round(scaled);
            if (
                !Number.isFinite(number)
                || Math.abs(scaled - rounded) > 1e-7
            ) {
                throw new Error(
                    'Protocol fingerprint decimals may use at most six places'
                );
            }
            return rounded;
        };
        return {
            schema_version: PROTOCOL_FINGERPRINT_SCHEMA_VERSION,
            task_version: config.task_version,
            protocol: {
                id: config.protocol_id,
                version: config.protocol_version,
                initial_span: config.initial_span,
                max_span: config.max_span,
                adaptive_min_span: config.adaptive_min_span,
                num_practice_rounds: config.num_practice_rounds,
                num_task_rounds: config.num_task_rounds,
                task_rounds_per_span: config.task_rounds_per_span,
                staircase_pass_threshold: config.staircase_pass_threshold,
                adaptive_target_reversals: config.adaptive_target_reversals,
                adaptive_discard_reversals: config.adaptive_discard_reversals
            },
            recall: {mode: config.recall_mode},
            presentation: {
                mode: config.presentation_mode,
                digit_duration_ms: config.digit_duration_ms,
                inter_stimulus_interval_ms: config.inter_stimulus_interval_ms,
                start_delay_ms: config.start_delay_ms,
                audio: {
                    audio_set_id: optional(config.audio_set_id),
                    audio_set_version: optional(config.audio_set_version),
                    audio_set_checksum: optional(config.audio_set_checksum),
                    recorded_audio_volume_millionths: decimalUnits(
                        config.recorded_audio_volume
                    ),
                    recorded_audio_timeout_ms: optional(config.recorded_audio_timeout_ms),
                    tts_language: optional(config.tts_language),
                    tts_voice_name: optional(config.tts_voice_name),
                    tts_rate_millionths: decimalUnits(config.tts_rate),
                    tts_pitch_millionths: decimalUnits(config.tts_pitch),
                    tts_volume_millionths: decimalUnits(config.tts_volume),
                    speech_utterance_timeout_ms: config.speech_utterance_timeout_ms
                }
            },
            response: {
                timeout_ms: config.response_timeout_ms,
                correction_policy: config.correction_policy
            },
            sequence: {
                source: config.sequence_source,
                generator_id: config.sequence_generator_id,
                administration_id: optional(config.administration_id),
                allow_zero: config.allow_zero,
                no_adjacent_repeats: config.no_adjacent_repeats,
                parallel_form_bank_id: optional(config.parallel_form_bank_id),
                parallel_form_bank_version: optional(config.parallel_form_bank_version),
                parallel_form_bank_checksum: optional(config.parallel_form_bank_checksum),
                parallel_form_id: optional(config.parallel_form_id)
            },
            language: config.language,
            focus_policy: config.focus_policy
        };
    }

    function protocolFingerprint(config) {
        const payload = protocolFingerprintPayload(config);
        const digest = sha256Hex(canonicalJson(payload));
        return {
            schema_version: PROTOCOL_FINGERPRINT_SCHEMA_VERSION,
            algorithm: PROTOCOL_FINGERPRINT_ALGORITHM,
            id: `sha256:${digest}`
        };
    }

    function clamp(value, minimum, maximum) {
        return Math.min(Math.max(value, minimum), maximum);
    }

    function utf8ByteLength(value) {
        return new TextEncoder().encode(String(value)).byteLength;
    }

    function eventLogLimitStatus(eventCount, eventBytes, recordLimit, byteLimit) {
        const records = Number(eventCount);
        const bytes = Number(eventBytes);
        const maximumRecords = Number(recordLimit);
        const maximumBytes = Number(byteLimit);
        return {
            record_limit_reached: records >= maximumRecords,
            record_limit_exceeded: records > maximumRecords,
            byte_limit_reached: bytes >= maximumBytes,
            byte_limit_exceeded: bytes > maximumBytes,
            capacity_reached: records >= maximumRecords || bytes >= maximumBytes,
            would_exceed: records > maximumRecords || bytes > maximumBytes
        };
    }

    function effectivePresentationMode(configuredMode, audioError) {
        return ['dual', 'dual_recorded_audio'].includes(configuredMode) && audioError
            ? 'visual_fallback'
            : configuredMode;
    }

    function terminalDurabilityStatus(state) {
        const taskCompleted = state.task_completed === true;
        const snapshotAcked = state.terminal_snapshot_acked === true;
        const formSubmitted = state.form_submission_started === true;
        const fallbackRequired = state.terminal_snapshot_fallback_required === true;
        const hasTaskData = state.has_task_data === true;
        const durable = snapshotAcked || formSubmitted;
        return {
            durable,
            awaiting_ack: taskCompleted && !snapshotAcked && !fallbackRequired
                && !formSubmitted,
            continue_enabled: taskCompleted
                && (snapshotAcked || fallbackRequired || formSubmitted),
            form_fallback_required: taskCompleted && fallbackRequired && !formSubmitted,
            warn_before_unload: taskCompleted ? !durable : hasTaskData
        };
    }

    function speakAndAwait(synthesis, utterance, options = {}) {
        const timeoutMs = Math.max(1, Number(options.timeout_ms) || 1);
        const setTimer = options.set_timeout || globalThis.setTimeout.bind(globalThis);
        const clearTimer = options.clear_timeout || globalThis.clearTimeout.bind(globalThis);
        const signal = options.signal || null;
        const invoke = (callback, value) => {
            if (typeof callback !== 'function') return;
            try {
                callback(value);
            } catch (_) {
                // Instrumentation callbacks must not prevent promise settlement.
            }
        };

        return new Promise((resolve) => {
            let settled = false;
            let timeoutId = null;
            const finish = (status, error = null) => {
                if (settled) return;
                settled = true;
                if (timeoutId !== null) clearTimer(timeoutId);
                signal?.removeEventListener?.('abort', abortPresentation);
                resolve({ok: status === 'ended', status, error});
            };
            const cancelAfterSettlement = () => {
                try {
                    synthesis?.cancel?.();
                } catch (_) {
                    // A later callback must not change the recorded failure.
                }
            };
            const abortPresentation = () => {
                invoke(options.on_error, {error: 'aborted'});
                finish('aborted', 'aborted');
                cancelAfterSettlement();
            };

            if (!synthesis || typeof synthesis.speak !== 'function') {
                invoke(options.on_error, {error: 'speech_synthesis_unavailable'});
                finish('error', 'speech_synthesis_unavailable');
                return;
            }
            utterance.onstart = (event) => {
                if (!settled) invoke(options.on_start, event);
            };
            utterance.onend = (event) => {
                if (settled) return;
                invoke(options.on_end, event);
                finish('ended');
            };
            utterance.onerror = (event) => {
                if (settled) return;
                const error = event?.error || 'unknown';
                invoke(options.on_error, event || {error});
                finish(
                    ['canceled', 'interrupted', 'aborted'].includes(error)
                        ? 'aborted'
                        : 'error',
                    error
                );
            };
            if (signal?.aborted) {
                abortPresentation();
                return;
            }
            signal?.addEventListener?.('abort', abortPresentation, {once: true});
            timeoutId = setTimer(() => {
                invoke(options.on_error, {error: 'speech_timeout'});
                finish('timeout', 'speech_timeout');
                cancelAfterSettlement();
            }, timeoutMs);
            try {
                synthesis.speak(utterance);
            } catch (error) {
                const name = error?.name || 'speech_exception';
                invoke(options.on_error, {error: name});
                finish('error', name);
            }
        });
    }

    // xmur3 and mulberry32 are compact deterministic 32-bit generators. They
    // are used for reproducible stimulus construction, not cryptography.
    function xmur3(text) {
        let hash = 1779033703 ^ text.length;
        for (let index = 0; index < text.length; index += 1) {
            hash = Math.imul(hash ^ text.charCodeAt(index), 3432918353);
            hash = (hash << 13) | (hash >>> 19);
        }
        return function nextHash() {
            hash = Math.imul(hash ^ (hash >>> 16), 2246822507);
            hash = Math.imul(hash ^ (hash >>> 13), 3266489909);
            return (hash ^= hash >>> 16) >>> 0;
        };
    }

    function createSeededRng(seed) {
        const seedFactory = xmur3(String(seed));
        let state = seedFactory();
        return function random() {
            state += 0x6D2B79F5;
            let value = state;
            value = Math.imul(value ^ (value >>> 15), value | 1);
            value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
            return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
        };
    }

    function digitPool(config) {
        return config.allow_zero
            ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
            : [1, 2, 3, 4, 5, 6, 7, 8, 9];
    }

    function generateDigits(rng, count, config) {
        if (typeof rng !== 'function') throw new TypeError('rng must be a function');
        if (!Number.isInteger(count) || count < 1) throw new RangeError('count must be positive');
        const pool = digitPool(config);
        const digits = [];
        for (let index = 0; index < count; index += 1) {
            let candidates = pool;
            if (config.no_adjacent_repeats && digits.length) {
                const previous = digits[digits.length - 1];
                candidates = pool.filter((digit) => digit !== previous);
            }
            const draw = Math.min(
                Math.floor(rng() * candidates.length),
                candidates.length - 1
            );
            digits.push(candidates[draw]);
        }
        return digits;
    }

    function parallelFormSequenceIndex(config, phase, oneBasedRoundNumber) {
        if (!Number.isInteger(oneBasedRoundNumber) || oneBasedRoundNumber < 1) {
            throw new RangeError('round number must be a positive integer');
        }
        if (phase === 'practice') return oneBasedRoundNumber - 1;
        if (phase === 'task') {
            return Number(config.num_practice_rounds) + oneBasedRoundNumber - 1;
        }
        throw new RangeError(`Unsupported task phase: ${phase}`);
    }

    function sequenceForRound(config, phase, oneBasedRoundNumber, span, rng) {
        if (config.sequence_source !== 'parallel_form') {
            return generateDigits(rng, span, config);
        }
        const sequenceIndex = parallelFormSequenceIndex(
            config,
            phase,
            oneBasedRoundNumber
        );
        const sequence = config.parallel_form_sequences?.[sequenceIndex];
        if (!Array.isArray(sequence)) {
            throw new RangeError(`Parallel form has no sequence at index ${sequenceIndex}`);
        }
        if (sequence.length !== span) {
            throw new RangeError(
                `Parallel-form span mismatch at index ${sequenceIndex}: expected ${span}`
            );
        }
        const pool = new Set(digitPool(config));
        if (sequence.some((digit) => !Number.isInteger(digit) || !pool.has(digit))) {
            throw new RangeError(`Parallel form contains an invalid digit at index ${sequenceIndex}`);
        }
        if (
            config.no_adjacent_repeats
            && sequence.some((digit, index) => index > 0 && digit === sequence[index - 1])
        ) {
            throw new RangeError(`Parallel form contains an adjacent repeat at index ${sequenceIndex}`);
        }
        return sequence.slice();
    }

    function targetDigits(stimulus, recallMode) {
        if (recallMode === 'forward') return stimulus.slice();
        if (recallMode === 'sequencing') return stimulus.slice().sort((a, b) => a - b);
        if (recallMode === 'backward') return stimulus.slice().reverse();
        throw new RangeError(`Unsupported recall mode: ${recallMode}`);
    }

    function fixedSpanForTaskRound(config, oneBasedTaskRoundNumber) {
        const block = Math.floor((oneBasedTaskRoundNumber - 1) / config.task_rounds_per_span);
        return Math.min(config.initial_span + block, config.max_span);
    }

    function createProtocolState(config) {
        if (!Object.prototype.hasOwnProperty.call(PROFILE_VERSIONS, config.protocol_id)) {
            throw new RangeError(`Unsupported protocol profile: ${config.protocol_id}`);
        }
        return {
            profile: config.protocol_id,
            profile_version: PROFILE_VERSIONS[config.protocol_id],
            current_span: config.initial_span,
            completed_task_rounds: 0,
            stopped: false,
            stop_reason: null,
            current_span_results: [],
            passed_spans: [],
            last_nonzero_step: 0,
            reversal_spans: []
        };
    }

    function recordProtocolResult(state, correct, taskRoundSpan, config) {
        if (state.stopped) throw new Error('Cannot record a result after protocol stop');
        const next = {
            ...state,
            current_span_results: state.current_span_results.slice(),
            passed_spans: state.passed_spans.slice(),
            reversal_spans: state.reversal_spans.slice(),
            completed_task_rounds: state.completed_task_rounds + 1
        };

        if (next.profile === 'fixed') {
            if (next.completed_task_rounds >= config.num_task_rounds) {
                next.stopped = true;
                next.stop_reason = 'scheduled_task_rounds_completed';
            } else {
                next.current_span = fixedSpanForTaskRound(
                    config,
                    next.completed_task_rounds + 1
                );
            }
            return next;
        }

        if (next.profile === 'staircase') {
            next.current_span_results.push(Boolean(correct));
            if (next.current_span_results.length >= config.task_rounds_per_span) {
                const nCorrect = next.current_span_results.filter(Boolean).length;
                if (nCorrect >= config.staircase_pass_threshold) {
                    next.passed_spans.push(taskRoundSpan);
                    if (taskRoundSpan >= config.max_span) {
                        next.stopped = true;
                        next.stop_reason = 'maximum_span_passed';
                    } else {
                        next.current_span = taskRoundSpan + 1;
                    }
                } else {
                    next.stopped = true;
                    next.stop_reason = 'failed_span_threshold';
                }
                next.current_span_results = [];
            }
            if (!next.stopped && next.completed_task_rounds >= config.num_task_rounds) {
                next.stopped = true;
                next.stop_reason = 'maximum_task_round_cap_reached';
            }
            return next;
        }

        const intendedStep = correct ? 1 : -1;
        const candidate = clamp(
            taskRoundSpan + intendedStep,
            config.adaptive_min_span,
            config.max_span
        );
        const actualStep = candidate === taskRoundSpan ? 0 : intendedStep;
        if (
            next.last_nonzero_step !== 0
            && actualStep !== 0
            && actualStep !== next.last_nonzero_step
        ) {
            next.reversal_spans.push(taskRoundSpan);
        }
        if (actualStep !== 0) next.last_nonzero_step = actualStep;
        next.current_span = candidate;
        if (next.reversal_spans.length >= config.adaptive_target_reversals) {
            next.stopped = true;
            next.stop_reason = 'target_reversals_reached';
        } else if (next.completed_task_rounds >= config.num_task_rounds) {
            next.stopped = true;
            next.stop_reason = 'maximum_task_round_cap_reached';
        }
        return next;
    }

    function mean(values) {
        return values.length
            ? values.reduce((total, value) => total + value, 0) / values.length
            : null;
    }

    function calculateSummaryMetrics(rounds, totalTimeMs) {
        const scoredTaskRounds = rounds.filter((round) => (
            round.phase === 'task'
            && (!round.status || round.status === 'completed')
        ));
        const results = scoredTaskRounds.map((round) => round.correct ? 1 : 0);
        const correctSpans = scoredTaskRounds
            .filter((round) => round.correct)
            .map((round) => Number(round.span));
        const responseTimes = scoredTaskRounds
            .map((round) => Number(round.recall_rt_ms))
            .filter((value) => Number.isFinite(value) && value >= 0);
        const nCorrect = results.reduce((sum, value) => sum + value, 0);
        const highestDigits = correctSpans.length ? Math.max(...correctSpans) : 0;
        let maxStreak = 0;
        let currentStreak = 0;
        results.forEach((result) => {
            currentStreak = result ? currentStreak + 1 : 0;
            maxStreak = Math.max(maxStreak, currentStreak);
        });
        const firstFailure = results.indexOf(0);
        return {
            n_correct: nCorrect,
            highest_digits: highestDigits,
            score_digits: nCorrect * highestDigits,
            correct_by_round: results.join(','),
            first_fail_round: firstFailure === -1 ? 0 : firstFailure + 1,
            avg_rt: Math.round(mean(responseTimes) || 0),
            total_time: Math.round(Math.max(0, totalTimeMs || 0)),
            max_streak: maxStreak,
            completed_task_rounds: scoredTaskRounds.length,
            timed_out_rounds: scoredTaskRounds.filter((round) => round.timed_out).length
        };
    }

    function deriveProtocolOutcome(rounds, config) {
        const scoredTaskRounds = rounds.filter((round) => (
            round.phase === 'task'
            && (!round.status || round.status === 'completed')
        ));
        const nCorrect = scoredTaskRounds.filter((round) => round.correct).length;
        const correctSpans = scoredTaskRounds
            .filter((round) => round.correct)
            .map((round) => round.span);
        const highestDigits = correctSpans.length ? Math.max(...correctSpans) : 0;
        const base = {
            schema_version: config.telemetry_schema_version || '1.1.0',
            protocol_id: config.protocol_id,
            protocol_version: PROFILE_VERSIONS[config.protocol_id],
            descriptive_only: true,
            validated_score: false,
            completed_task_rounds: scoredTaskRounds.length,
            sequence_source: config.sequence_source || 'generated',
            parallel_form_bank_id: config.parallel_form_bank_id || null,
            parallel_form_bank_version: config.parallel_form_bank_version || null,
            parallel_form_bank_checksum: config.parallel_form_bank_checksum || null,
            parallel_form_id: config.parallel_form_id || null,
            protocol_fingerprint_algorithm: config.protocol_fingerprint_algorithm || null,
            protocol_fingerprint_id: config.protocol_fingerprint_id || null
        };

        if (config.protocol_id === 'fixed') {
            return {
                ...base,
                primary_outcome: {
                    name: 'n_correct',
                    value: nCorrect,
                    direction: 'higher_is_better'
                },
                secondary_descriptives: ['highest_digits', 'max_streak'],
                highest_digits: highestDigits,
                protocol_span_estimate: highestDigits
            };
        }

        if (config.protocol_id === 'staircase') {
            const bySpan = new Map();
            scoredTaskRounds.forEach((round) => {
                if (!bySpan.has(round.span)) bySpan.set(round.span, []);
                bySpan.get(round.span).push(round);
            });
            const passedSpans = [];
            bySpan.forEach((spanTaskRounds, span) => {
                const tested = spanTaskRounds.slice(0, config.task_rounds_per_span);
                if (
                    tested.length >= config.task_rounds_per_span
                    && tested.filter((round) => round.correct).length
                        >= config.staircase_pass_threshold
                ) passedSpans.push(Number(span));
            });
            passedSpans.sort((a, b) => a - b);
            const estimate = passedSpans.length ? Math.max(...passedSpans) : 0;
            return {
                ...base,
                primary_outcome: {
                    name: 'highest_passed_span',
                    value: estimate,
                    direction: 'higher_is_better'
                },
                secondary_descriptives: ['n_correct', 'highest_digits'],
                highest_passed_span: estimate,
                passed_spans: passedSpans,
                protocol_span_estimate: estimate
            };
        }

        const reversalSpans = [];
        let previousStep = 0;
        scoredTaskRounds.forEach((round) => {
            const intended = round.correct ? 1 : -1;
            const nextSpan = clamp(
                round.span + intended,
                config.adaptive_min_span,
                config.max_span
            );
            const step = nextSpan === round.span ? 0 : intended;
            if (previousStep && step && step !== previousStep) {
                reversalSpans.push(round.span);
            }
            if (step) previousStep = step;
        });
        const retained = reversalSpans.slice(config.adaptive_discard_reversals);
        const meanSpan = mean(retained);
        return {
            ...base,
            primary_outcome: {
                name: 'mean_span',
                value: meanSpan,
                direction: 'higher_is_better'
            },
            secondary_descriptives: ['n_correct', 'highest_digits', 'n_reversals'],
            reversal_spans: reversalSpans,
            discarded_reversals: Math.min(
                config.adaptive_discard_reversals,
                reversalSpans.length
            ),
            retained_reversal_spans: retained,
            mean_span: meanSpan,
            mean_retained_reversal_span: meanSpan,
            estimate_status: retained.length ? 'available' : 'insufficient_reversals',
            protocol_span_estimate: meanSpan
        };
    }

    function rehydrateProtocolState(rounds, config) {
        let protocol = createProtocolState(config);
        const completedTaskRounds = rounds.filter((round) => (
            round.phase === 'task'
            && round.status === 'completed'
        ));
        for (const round of completedTaskRounds) {
            if (protocol.stopped) break;
            protocol = recordProtocolResult(
                protocol,
                Boolean(round.correct),
                Number(round.span),
                config
            );
        }
        return protocol;
    }

    function rehydrateTaskState(rounds, config, qualityFlags = {}) {
        const baseProtocol = rehydrateProtocolState(rounds, config);
        const guardStopped = qualityFlags?.task_stopped_for_telemetry_guard === true;
        const presentationStopped =
            qualityFlags?.task_stopped_for_presentation_failure === true;
        const externalStopReason = guardStopped
            ? 'telemetry_storage_guard'
            : presentationStopped
                ? 'presentation_failure'
                : null;
        const protocol = externalStopReason
            ? {
                ...baseProtocol,
                stopped: true,
                stop_reason: externalStopReason
            }
            : baseProtocol;
        const practiceCompleted = rounds.filter((round) => (
            round.phase === 'practice' && round.status === 'completed'
        )).length;
        const taskCompleted = protocol.stopped;
        return {
            guard_stopped: guardStopped,
            presentation_stopped: presentationStopped,
            practice_completed: practiceCompleted,
            protocol,
            task_completed: taskCompleted,
            mode: taskCompleted
                ? 'completed'
                : practiceCompleted < Number(config.num_practice_rounds || 0)
                    ? 'ready_practice'
                    : 'ready_task'
        };
    }

    function markInterruptedRoundsForReload(rounds, interruptedAtIso) {
        const newlyInterruptedRoundIds = [];
        rounds.forEach((round) => {
            if (['in_progress', 'response_open'].includes(round.status)) {
                round.status = 'interrupted';
                round.interrupted_at_iso = interruptedAtIso;
                round.interruption_reason = 'page_reload';
                round.correct = null;
                delete round.response_draft;
                newlyInterruptedRoundIds.push(round.round_id || null);
            }
        });
        return newlyInterruptedRoundIds;
    }

    function sanitizeDigitString(value, maximumLength) {
        return String(value || '').replace(/\D/g, '').slice(0, maximumLength);
    }

    return Object.freeze({
        PARALLEL_FORM_SEQUENCE_ID,
        PROFILE_VERSIONS,
        PROTOCOL_FINGERPRINT_ALGORITHM,
        PROTOCOL_FINGERPRINT_SCHEMA_VERSION,
        SEQUENCE_GENERATOR_ID,
        calculateSummaryMetrics,
        canonicalJson,
        clamp,
        createProtocolState,
        createSeededRng,
        deriveProtocolOutcome,
        digitPool,
        effectivePresentationMode,
        eventLogLimitStatus,
        fixedSpanForTaskRound,
        generateDigits,
        mean,
        markInterruptedRoundsForReload,
        parallelFormSequenceIndex,
        protocolFingerprint,
        protocolFingerprintPayload,
        recordProtocolResult,
        rehydrateProtocolState,
        rehydrateTaskState,
        sanitizeDigitString,
        sequenceForRound,
        sha256Hex,
        speakAndAwait,
        targetDigits,
        terminalDurabilityStatus,
        utf8ByteLength
    });
}));
