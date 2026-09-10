(function (root, factory) {
    'use strict';
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.DSBStandalone = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
    'use strict';

    const VERSION = '1.1.0';
    const RELEASE_QUERY = '?v=1.1.0-20260812';
    const PROTOCOL_FLOAT_SCALE = 1000000;
    const GENERATOR_ID = 'xmur3-mulberry32-v1';
    const PARALLEL_FORM_SEQUENCE_ID = 'parallel-form-bank-v1';
    const PARALLEL_FORM_BANK = Object.freeze({
        bank_id: 'dsb-fixed-3-to-9',
        bank_version: '1.0.0',
        content_checksum: 'd032f687b59e4a7018b62644bf5545608800bf0415e64c4240c6581303a9e15d'
    });
    const PROTOCOLS = new Set(['fixed', 'staircase', 'one_up_one_down']);
    const RECALL_MODES = new Set(['forward', 'backward', 'sequencing']);
    const PRESENTATION_MODES = new Set([
        'visual',
        'speech_synthesis',
        'dual',
        'recorded_audio',
        'dual_recorded_audio'
    ]);
    const CORRECTION_POLICIES = new Set(['editable', 'no_correction']);
    const SEQUENCE_SOURCES = new Set(['generated', 'parallel_form']);
    const CONFIG_KEYS = new Set([
        'protocol_id',
        'recall_mode',
        'presentation_mode',
        'language',
        'initial_span',
        'max_span',
        'adaptive_min_span',
        'num_task_rounds',
        'num_practice_rounds',
        'task_rounds_per_span',
        'staircase_pass_threshold',
        'adaptive_target_reversals',
        'adaptive_discard_reversals',
        'digit_duration_ms',
        'inter_stimulus_interval_ms',
        'start_delay_ms',
        'response_timeout_ms',
        'correction_policy',
        'allow_zero',
        'no_adjacent_repeats',
        'sequence_source',
        'parallel_form_id',
        'tts_language',
        'tts_voice_name',
        'tts_rate',
        'tts_pitch',
        'tts_volume',
        'speech_utterance_timeout_ms',
        'audio_set_id',
        'audio_set_version',
        'audio_set_checksum',
        'audio_file_sha256',
        'recorded_audio_files',
        'recorded_audio_volume',
        'recorded_audio_timeout_ms',
        'sequence_seed',
        'administration_id',
        'runtime_metadata_level'
    ]);
    const HIDDEN_FIELDS = [
        'score_digits',
        'n_correct',
        'highest_digits',
        'correct_by_round',
        'first_fail_round',
        'avg_rt',
        'total_time',
        'max_streak',
        'round_data_json',
        'event_data_json',
        'runtime_metadata_json',
        'quality_flags_json',
        'protocol_outcome_json',
        'completed_task_rounds',
        'timed_out_rounds',
        'focus_loss_count',
        'protocol_span_estimate',
        'submission_snapshot_id',
        'submission_client_token'
    ];
    const JSON_OUTPUT_FIELDS = new Set([
        'round_data_json',
        'event_data_json',
        'runtime_metadata_json',
        'quality_flags_json',
        'protocol_outcome_json'
    ]);
    const scriptSource = root.document?.currentScript?.src || '';
    const defaultAssetBase = scriptSource
        ? scriptSource.slice(0, scriptSource.lastIndexOf('/') + 1)
        : '';
    const nodeCore = typeof module === 'object' && module.exports
        ? require('./dsb_core.js')
        : null;
    const nodeRecordedAudio = typeof module === 'object' && module.exports
        ? require('./dsb_recorded_audio.js')
        : null;
    const nodeParallelFormBank = typeof module === 'object' && module.exports
        ? require('./data/dsb_parallel_forms_v1.json')
        : null;
    let activeMount = null;
    let validatedParallelFormBank = null;
    let styleLoadPromise = null;

    function releaseAsset(path) {
        return `${defaultAssetBase}${path}${RELEASE_QUERY}`;
    }

    function boundedInteger(value, fallback, minimum, maximum) {
        if (value === '' || value === null || value === undefined) return fallback;
        const parsed = Number(value);
        if (!Number.isFinite(parsed)) return fallback;
        return Math.min(Math.max(Math.trunc(parsed), minimum), maximum);
    }

    function hasValue(source, key) {
        return Object.prototype.hasOwnProperty.call(source, key)
            && source[key] !== ''
            && source[key] !== null
            && source[key] !== undefined;
    }

    function checkedInteger(source, key, fallback, minimum, maximum) {
        if (!hasValue(source, key)) return fallback;
        const value = source[key];
        if (!Number.isInteger(value) || value < minimum || value > maximum) {
            throw new Error(`${key} must be an integer from ${minimum} to ${maximum}`);
        }
        return value;
    }

    function checkedNumber(source, key, fallback, minimum, maximum) {
        const value = hasValue(source, key) ? source[key] : fallback;
        if (typeof value !== 'number' || !Number.isFinite(value)
            || value < minimum || value > maximum) {
            throw new Error(`${key} must be a number from ${minimum} to ${maximum}`);
        }
        const scaled = value * PROTOCOL_FLOAT_SCALE;
        const rounded = Math.round(scaled);
        if (Math.abs(scaled - rounded) > 1e-7) {
            throw new Error(`${key} may use at most six decimal places`);
        }
        return rounded / PROTOCOL_FLOAT_SCALE;
    }

    function checkedBoolean(source, key, fallback) {
        if (!hasValue(source, key)) return fallback;
        if (typeof source[key] !== 'boolean') {
            throw new Error(`${key} must be true or false`);
        }
        return source[key];
    }

    function requiredChoice(value, fallback, choices, label) {
        const normalized = String(value ?? fallback).trim().toLowerCase();
        if (!choices.has(normalized)) throw new Error(`Unsupported ${label}: ${normalized}`);
        return normalized;
    }

    function deepFreeze(value) {
        if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
        Object.values(value).forEach(deepFreeze);
        return Object.freeze(value);
    }

    function jsonClone(value) {
        return JSON.parse(JSON.stringify(value));
    }

    function coreApi() {
        const api = root.DSBCore || nodeCore;
        if (!api || typeof api.protocolFingerprint !== 'function') {
            throw new Error('Load dsb_core.js before creating a standalone configuration');
        }
        return api;
    }

    function recordedAudioApi() {
        const api = root.DSBRecordedAudio || nodeRecordedAudio;
        if (!api || typeof api.validateConfig !== 'function') {
            throw new Error('Load dsb_recorded_audio.js before using recorded audio');
        }
        return api;
    }

    function parallelFormBank() {
        return root.DSBParallelFormBankV1 || nodeParallelFormBank;
    }

    function checkedParallelFormBank() {
        if (validatedParallelFormBank) return validatedParallelFormBank;
        const bank = parallelFormBank();
        if (!bank || typeof bank !== 'object' || Array.isArray(bank)) {
            throw new Error('The versioned parallel-form bank is not loaded');
        }
        if (
            bank.bank_id !== PARALLEL_FORM_BANK.bank_id
            || bank.bank_version !== PARALLEL_FORM_BANK.bank_version
            || bank.content_checksum !== PARALLEL_FORM_BANK.content_checksum
        ) {
            throw new Error('The versioned parallel-form bank does not match this release');
        }
        const content = {...bank};
        delete content.content_checksum;
        const core = coreApi();
        const checksum = core.sha256Hex(core.canonicalJson(content));
        if (checksum !== bank.content_checksum) {
            throw new Error('The versioned parallel-form bank checksum does not match');
        }
        validatedParallelFormBank = bank;
        return validatedParallelFormBank;
    }

    function attachParallelForm(config, formId) {
        const normalizedFormId = String(formId ?? '').trim().toUpperCase();
        if (!['A', 'B'].includes(normalizedFormId)) {
            throw new Error('parallel_form_id must be A or B');
        }
        const bank = checkedParallelFormBank();
        const schedule = bank.schedule;
        const required = {
            protocol_id: schedule.protocol_id,
            num_practice_rounds: schedule.num_practice_rounds,
            num_task_rounds: schedule.num_task_rounds,
            initial_span: schedule.initial_span,
            max_span: schedule.max_span,
            task_rounds_per_span: schedule.task_rounds_per_span,
            allow_zero: false,
            no_adjacent_repeats: true
        };
        const mismatches = Object.entries(required)
            .filter(([key, expected]) => config[key] !== expected)
            .map(([key]) => key);
        if (mismatches.length) {
            throw new Error(
                'The versioned parallel forms require their fixed 1+14 schedule '
                + `and digit constraints; mismatched settings: ${mismatches.join(', ')}`
            );
        }
        config.sequence_source = 'parallel_form';
        config.sequence_generator_id = PARALLEL_FORM_SEQUENCE_ID;
        config.parallel_form_bank_id = bank.bank_id;
        config.parallel_form_bank_version = bank.bank_version;
        config.parallel_form_bank_checksum = bank.content_checksum;
        config.parallel_form_id = normalizedFormId;
        config.parallel_form_balance_status = bank.status;
        config.parallel_form_balance_rule_id = bank.balance_rule.id;
        config.parallel_form_sequences = jsonClone(bank.forms[normalizedFormId]);
    }

    function createConfig(source = {}) {
        if (!source || typeof source !== 'object' || Array.isArray(source)) {
            throw new Error('The DSB configuration must be an object');
        }
        const unknownKeys = Object.keys(source).filter((key) => !CONFIG_KEYS.has(key));
        if (unknownKeys.length) {
            throw new Error(`Unknown DSB setting: ${unknownKeys.join(', ')}`);
        }
        const protocol = requiredChoice(
            source.protocol_id,
            'fixed',
            PROTOCOLS,
            'protocol_id'
        );
        const recallMode = requiredChoice(
            source.recall_mode,
            'backward',
            RECALL_MODES,
            'recall_mode'
        );
        const presentationMode = requiredChoice(
            source.presentation_mode,
            'dual',
            PRESENTATION_MODES,
            'presentation_mode'
        );
        const correctionPolicy = requiredChoice(
            source.correction_policy,
            'editable',
            CORRECTION_POLICIES,
            'correction_policy'
        );
        const sequenceSource = requiredChoice(
            source.sequence_source,
            'generated',
            SEQUENCE_SOURCES,
            'sequence_source'
        );
        const requestedParallelForm = String(
            source.parallel_form_id ?? ''
        ).trim().toUpperCase();
        if (sequenceSource === 'generated' && requestedParallelForm) {
            throw new Error(
                'parallel_form_id is only used when sequence_source is parallel_form'
            );
        }
        const initialSpan = checkedInteger(source, 'initial_span', 3, 1, 30);
        const maximumSpan = checkedInteger(source, 'max_span', 9, initialSpan, 40);
        const minimumSpan = checkedInteger(
            source,
            'adaptive_min_span',
            2,
            1,
            initialSpan
        );
        const digitDuration = checkedInteger(
            source,
            'digit_duration_ms',
            1000,
            100,
            10000
        );
        const startDelay = source.start_delay_ms === ''
            || source.start_delay_ms === null
            || source.start_delay_ms === undefined
            ? digitDuration
            : checkedInteger(source, 'start_delay_ms', digitDuration, 0, 10000);
        const taskRoundsPerSpan = checkedInteger(
            source,
            'task_rounds_per_span',
            2,
            1,
            10
        );
        const targetReversals = checkedInteger(
            source,
            'adaptive_target_reversals',
            6,
            2,
            40
        );
        const language = String(source.language ?? 'en').trim().toLowerCase();
        if (!['de', 'en'].includes(language)) {
            throw new Error('language must be de or en');
        }
        if (typeof source.sequence_seed !== 'string') {
            throw new Error('sequence_seed must be a stable, non-empty string');
        }
        const sequenceSeed = source.sequence_seed.trim();
        if (!sequenceSeed) {
            throw new Error('sequence_seed must be a stable, non-empty value');
        }
        const ttsVolume = checkedNumber(source, 'tts_volume', 1, 0, 1);
        if (presentationMode === 'speech_synthesis' && ttsVolume <= 0) {
            throw new Error('tts_volume must be greater than 0 in speech_synthesis mode');
        }
        const metadataLevel = String(
            source.runtime_metadata_level ?? 'minimal'
        ).trim().toLowerCase();
        if (!['none', 'minimal', 'standard'].includes(metadataLevel)) {
            throw new Error('runtime_metadata_level must be none, minimal, or standard');
        }
        if (hasValue(source, 'tts_language') && typeof source.tts_language !== 'string') {
            throw new Error('tts_language must be a string');
        }
        if (hasValue(source, 'tts_voice_name') && typeof source.tts_voice_name !== 'string') {
            throw new Error('tts_voice_name must be a string');
        }
        if (hasValue(source, 'administration_id')
            && typeof source.administration_id !== 'string') {
            throw new Error('administration_id must be a string');
        }
        const recordedAudioKeys = [
            'audio_set_id',
            'audio_set_version',
            'audio_set_checksum',
            'audio_file_sha256',
            'recorded_audio_files',
            'recorded_audio_volume',
            'recorded_audio_timeout_ms'
        ];
        if (
            !['recorded_audio', 'dual_recorded_audio'].includes(presentationMode)
            && recordedAudioKeys.some((key) => hasValue(source, key))
        ) {
            throw new Error(
                'Recorded-audio settings are only used with a recorded-audio presentation mode'
            );
        }
        const recordedAudio = ['recorded_audio', 'dual_recorded_audio'].includes(
            presentationMode
        ) ? recordedAudioApi().validateConfig({
            ...source,
            presentation_mode: presentationMode,
            allow_zero: checkedBoolean(source, 'allow_zero', false)
        }) : null;
        const protocolVersion = coreApi().PROFILE_VERSIONS?.[protocol];
        if (typeof protocolVersion !== 'string' || !protocolVersion) {
            throw new Error(`No version is defined for protocol_id: ${protocol}`);
        }
        const config = {
            task_version: VERSION,
            telemetry_schema_version: VERSION,
            protocol_id: protocol,
            protocol_version: protocolVersion,
            recall_mode: recallMode,
            presentation_mode: presentationMode,
            language,
            initial_span: initialSpan,
            max_span: maximumSpan,
            adaptive_min_span: minimumSpan,
            num_task_rounds: checkedInteger(
                source,
                'num_task_rounds',
                14,
                1,
                200
            ),
            num_practice_rounds: checkedInteger(
                source,
                'num_practice_rounds',
                1,
                0,
                20
            ),
            task_rounds_per_span: taskRoundsPerSpan,
            staircase_pass_threshold: checkedInteger(
                source,
                'staircase_pass_threshold',
                1,
                1,
                taskRoundsPerSpan
            ),
            adaptive_target_reversals: targetReversals,
            adaptive_discard_reversals: checkedInteger(
                source,
                'adaptive_discard_reversals',
                2,
                0,
                targetReversals - 1
            ),
            digit_duration_ms: digitDuration,
            inter_stimulus_interval_ms: checkedInteger(
                source,
                'inter_stimulus_interval_ms',
                0,
                0,
                5000
            ),
            start_delay_ms: startDelay,
            response_timeout_ms: checkedInteger(
                source,
                'response_timeout_ms',
                0,
                0,
                600000
            ),
            correction_policy: correctionPolicy,
            allow_zero: checkedBoolean(source, 'allow_zero', false),
            no_adjacent_repeats: checkedBoolean(
                source,
                'no_adjacent_repeats',
                true
            ),
            focus_policy: 'flag',
            tts_language: String(
                source.tts_language || (language === 'de' ? 'de-DE' : 'en-US')
            ),
            tts_voice_name: String(source.tts_voice_name ?? ''),
            tts_rate: checkedNumber(source, 'tts_rate', 1, 0.1, 3),
            tts_pitch: checkedNumber(source, 'tts_pitch', 1, 0, 2),
            tts_volume: ttsVolume,
            speech_utterance_timeout_ms: checkedInteger(
                source,
                'speech_utterance_timeout_ms',
                15000,
                1000,
                60000
            ),
            audio_set_id: recordedAudio?.audio_set_id || null,
            audio_set_version: recordedAudio?.audio_set_version || null,
            audio_set_checksum: recordedAudio?.audio_set_checksum || null,
            audio_file_sha256: recordedAudio
                ? {...recordedAudio.audio_file_sha256}
                : {},
            recorded_audio_files: recordedAudio
                ? {...recordedAudio.recorded_audio_files}
                : {},
            recorded_audio_volume: recordedAudio?.recorded_audio_volume ?? null,
            recorded_audio_timeout_ms:
                recordedAudio?.recorded_audio_timeout_ms ?? null,
            sequence_seed: sequenceSeed,
            sequence_source: sequenceSource,
            sequence_generator_id: GENERATOR_ID,
            parallel_form_bank_id: null,
            parallel_form_bank_version: null,
            parallel_form_bank_checksum: null,
            parallel_form_id: null,
            parallel_form_balance_status: null,
            parallel_form_balance_rule_id: null,
            parallel_form_sequences: [],
            administration_id: String(source.administration_id || 'standalone-main'),
            server_canonicalization_round_limit: 250,
            client_round_record_limit: 250,
            client_event_record_limit: 4000,
            client_event_log_byte_limit: 400000,
            telemetry_field_byte_limit: 700000,
            telemetry_warning_bytes: 600000,
            live_snapshot_byte_limit: 900000,
            live_snapshot_warning_bytes: 750000,
            runtime_metadata_level: metadataLevel,
            research_only: true,
            clinical_instrument: false
        };
        if (sequenceSource === 'parallel_form') {
            attachParallelForm(config, requestedParallelForm);
        }
        const fingerprint = coreApi().protocolFingerprint(config);
        config.protocol_fingerprint_schema_version = fingerprint.schema_version;
        config.protocol_fingerprint_algorithm = fingerprint.algorithm;
        config.protocol_fingerprint_id = fingerprint.id;
        return deepFreeze(config);
    }

    function emptyState() {
        return {
            rounds: [],
            events: [],
            runtime_metadata: {},
            quality_flags: {},
            protocol_outcome: {},
            checkpoint_snapshot_id: 0
        };
    }

    function normalizeInitialState(source) {
        if (source === undefined || source === null) return emptyState();
        if (typeof source !== 'object' || Array.isArray(source)) {
            throw new Error('initialState must be an object');
        }
        const cloned = jsonClone(source);
        return {
            rounds: Array.isArray(cloned.rounds) ? cloned.rounds : [],
            events: Array.isArray(cloned.events) ? cloned.events : [],
            runtime_metadata: cloned.runtime_metadata
                && typeof cloned.runtime_metadata === 'object'
                && !Array.isArray(cloned.runtime_metadata)
                ? cloned.runtime_metadata
                : {},
            quality_flags: cloned.quality_flags
                && typeof cloned.quality_flags === 'object'
                && !Array.isArray(cloned.quality_flags)
                ? cloned.quality_flags
                : {},
            protocol_outcome: cloned.protocol_outcome
                && typeof cloned.protocol_outcome === 'object'
                && !Array.isArray(cloned.protocol_outcome)
                ? cloned.protocol_outcome
                : {},
            checkpoint_snapshot_id: boundedInteger(
                cloned.checkpoint_snapshot_id,
                0,
                0,
                1000000
            )
        };
    }

    function participantCopy(config) {
        const isGerman = config.language === 'de';
        const recall = config.recall_mode;
        const rule = isGerman
            ? recall === 'forward'
                ? 'in derselben Reihenfolge aus.'
                : recall === 'sequencing'
                    ? 'von der kleinsten bis zur größten Ziffer aus.'
                    : 'in umgekehrter Reihenfolge aus.'
            : recall === 'forward'
                ? 'in the same order.'
                : recall === 'sequencing'
                    ? 'from smallest to largest.'
                    : 'in reverse order.';
        const shortRule = isGerman
            ? recall === 'forward'
                ? 'Wählen Sie die Ziffern in derselben Reihenfolge aus.'
                : recall === 'sequencing'
                    ? 'Wählen Sie die Ziffern von der kleinsten bis zur größten aus.'
                    : 'Wählen Sie die Ziffern in umgekehrter Reihenfolge aus.'
            : recall === 'forward'
                ? 'Select the digits in the same order.'
                : recall === 'sequencing'
                    ? 'Select the digits from smallest to largest.'
                    : 'Select the digits in reverse order.';
        const exampleAnswer = recall === 'forward'
            ? '6 · 8 · 2'
            : recall === 'sequencing'
                ? '2 · 6 · 8'
                : '2 · 8 · 6';
        return {isGerman, rule, shortRule, exampleAnswer};
    }

    function hiddenFieldsMarkup() {
        const emptyJson = new Set(['round_data_json', 'event_data_json']);
        return HIDDEN_FIELDS.map((id) => {
            const value = emptyJson.has(id)
                ? '[]'
                : JSON_OUTPUT_FIELDS.has(id)
                    ? '{}'
                    : id === 'correct_by_round' || id === 'submission_client_token'
                        ? ''
                        : '0';
            return `<input type="hidden" id="${id}" name="${id}" value="${value}">`;
        }).join('');
    }

    function createMarkup(config) {
        const copy = participantCopy(config);
        const de = copy.isGerman;
        const hasPractice = config.num_practice_rounds > 0;
        const keys = '123456789'.split('').map((digit) => (
            `<button type="button" class="dsb-key dsb-digit-key" data-digit="${digit}" disabled>${digit}</button>`
        )).join('');
        return `
<form id="dsb-standalone-form" class="dsb-standalone-page" novalidate>
<div id="dsb-app" class="dsb-shell" lang="${config.language}" data-ui-state="ready">
    ${hiddenFieldsMarkup()}
    <header class="dsb-hero">
        <div>
            <h1>${de ? 'Gedächtnisaufgabe' : 'Memory task'}</h1>
            <p class="dsb-subtitle">${de
                ? `Merken Sie sich jede Ziffernfolge und wählen Sie die Ziffern anschließend ${copy.rule}`
                : `Remember each sequence, then select the digits ${copy.rule}`}</p>
        </div>
    </header>
    <div class="dsb-layout">
        <main id="task-card" class="dsb-card" aria-labelledby="task-heading">
            <div class="dsb-card-topline">
                <div>
                    <p id="phase-label" class="dsb-phase">${hasPractice
                        ? (de ? 'Übungsrunde' : 'Practice round')
                        : (de ? 'Aufgabenrunde' : 'Task round')}</p>
                    <h2 id="task-heading">${de ? 'Bereit, wenn Sie es sind' : 'Ready when you are'}</h2>
                </div>
                <button type="button" id="instructions" class="dsb-button dsb-button-quiet dsb-instructions-button">${de ? 'Anleitung' : 'Instructions'}</button>
            </div>
            <div id="progress-wrap" class="dsb-progress-wrap">
                <div class="dsb-progress-label"><span id="progress-text">${de ? 'Noch nicht begonnen' : 'Not started'}</span></div>
                <div class="dsb-progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="${config.num_task_rounds}" aria-valuenow="0" id="task-progress"><span id="progress-fill"></span></div>
            </div>
            <section id="task-stage" class="dsb-stage" aria-labelledby="stage-label">
                <p id="stage-label" class="dsb-stage-label">${de ? 'Ziffern' : 'Digits'}</p>
                <div id="stimulus-frame" class="dsb-stimulus-frame" aria-live="off">
                    <span id="arrPrint" class="dsb-stimulus" aria-hidden="true">—</span>
                    <span id="audio-cue" class="dsb-audio-cue" hidden aria-hidden="true"><svg viewBox="0 0 24 24" role="img" aria-label="${de ? 'Ton' : 'Audio'}"><path d="M4 9v6h4l5 4V5L8 9H4Zm12.5 3a4.5 4.5 0 0 0-2.1-3.8v7.6a4.5 4.5 0 0 0 2.1-3.8Zm-2.1-8.5v2.1a7 7 0 0 1 0 12.8v2.1a9 9 0 0 0 0-17Z"/></svg></span>
                </div>
                <p id="task-status" class="dsb-status" aria-live="polite">${de ? 'Starten Sie, sobald Sie bereit sind.' : 'Start when you are ready.'}</p>
                <p id="task-alert" class="dsb-alert" role="alert" hidden></p>
            </section>
            <section id="response-panel" class="dsb-response" aria-labelledby="response-label">
                <div class="dsb-response-heading">
                    <label id="response-label" for="digit_input">${de ? 'Ihre Antwort' : 'Your response'}</label>
                    <span id="response-counter" aria-live="polite">${de ? '0 Ziffern eingegeben' : '0 digits entered'}</span>
                </div>
                <input type="text" id="digit_input" name="digit_input_display" class="dsb-response-input" inputmode="none" autocomplete="off" autocapitalize="off" spellcheck="false" readonly tabindex="-1" aria-readonly="true" disabled aria-describedby="response-help">
                <p id="response-help" class="dsb-help">${config.correction_policy === 'no_correction'
                    ? (de
                        ? 'Wählen Sie jede Ziffer sorgfältig aus. Jede Auswahl ist endgültig.'
                        : 'Select each digit carefully. Each selection is final.')
                    : (de
                        ? 'Wählen Sie die Ziffern mit den Zahlentasten auf dem Bildschirm. Mit Löschen entfernen Sie die letzte Ziffer; mit Leeren beginnen Sie die Antwort neu.'
                        : 'Select the digits using the number buttons on the screen. Delete removes the last digit; Clear starts the response again.')}</p>
                <div class="dsb-keypad" aria-label="${de ? 'Zifferntastenfeld' : 'Digit keypad'}">
                    ${keys}
                    <button type="button" id="delete-digit" class="dsb-key dsb-key-action" disabled aria-label="${de ? 'Letzte Ziffer löschen' : 'Delete last digit'}"><span class="dsb-key-action-icon" aria-hidden="true">⌫</span><span>${de ? 'Löschen' : 'Delete'}</span></button>
                    <button type="button" class="dsb-key dsb-digit-key" data-digit="0" id="zero-key" disabled>0</button>
                    <button type="button" id="clear-digits" class="dsb-key dsb-key-action" disabled aria-label="${de ? 'Antwort leeren' : 'Clear response'}"><span class="dsb-key-action-icon" aria-hidden="true">×</span><span>${de ? 'Leeren' : 'Clear'}</span></button>
                </div>
                <div class="dsb-actions">
                    <button type="button" id="start" class="dsb-button dsb-button-primary">${hasPractice
                        ? (de ? 'Übungsrunde starten' : 'Start practice round')
                        : (de ? 'Aufgabe starten' : 'Start task')}</button>
                    <button type="button" id="enter_digits" class="dsb-button dsb-button-accent" disabled>${de ? 'Antwort bestätigen' : 'Confirm answer'}</button>
                    <button type="button" id="reload-task" class="dsb-button dsb-button-primary" hidden>${de ? 'Aufgabe neu laden' : 'Reload task'}</button>
                </div>
            </section>
        </main>
        <aside class="dsb-aside" aria-label="${de ? 'So geht es' : 'What to do'}">
            <p class="dsb-aside-kicker">${de ? 'So geht es' : 'What to do'}</p>
            <ol class="dsb-steps">
                <li><span>1</span><p>${de ? '<strong>Ansehen oder anhören.</strong> Die Ziffern kommen einzeln nacheinander.' : '<strong>Watch or listen.</strong> The digits come one at a time.'}</p></li>
                <li><span>2</span><p>${de ? '<strong>Merken.</strong> Behalten Sie die ganze Folge im Gedächtnis.' : '<strong>Remember.</strong> Keep the whole sequence in mind.'}</p></li>
                <li><span>3</span><p><strong>${de ? 'Auswählen.' : 'Select.'}</strong> ${copy.shortRule}</p></li>
                <li><span>4</span><p>${de ? '<strong>Bestätigen.</strong> Prüfen Sie Ihre Antwort und bestätigen Sie sie.' : '<strong>Confirm.</strong> Check your answer, then confirm it.'}</p></li>
            </ol>
        </aside>
    </div>
    <button type="submit" class="dsb-button dsb-button-primary dsb-continue" id="next_button" hidden>${de ? 'Weiter' : 'Continue'}</button>
    <dialog id="PracticeFeedbackModal" class="dsb-dialog dsb-feedback-dialog" aria-labelledby="practice-feedback-title" aria-describedby="practice-feedback-message practice-feedback-answer-label practice-feedback-answer">
        <div id="practice-feedback-icon" class="dsb-feedback-icon" aria-hidden="true">✓</div>
        <p class="dsb-eyebrow">${de ? 'Übungsfeedback' : 'Practice feedback'}</p>
        <h2 id="practice-feedback-title">${de ? 'Richtig!' : 'Correct!'}</h2>
        <p id="practice-feedback-message" class="dsb-feedback-message">${de ? 'Das war genau richtig.' : 'That was exactly right.'}</p>
        <div class="dsb-feedback-answer-wrap"><span id="practice-feedback-answer-label">${de ? 'Richtige Antwort' : 'Correct answer'}</span><strong id="practice-feedback-answer">—</strong></div>
        <button type="button" id="practice-feedback-continue" class="dsb-button dsb-button-primary dsb-dialog-action" autofocus>${de ? 'Weiter' : 'Continue'}</button>
    </dialog>
    <dialog id="InstructionsModal" class="dsb-dialog" aria-labelledby="modalTitle" aria-describedby="modalDescription">
        <div class="dsb-dialog-head"><div><p class="dsb-eyebrow">${de ? 'Vor dem Start' : 'Before you begin'}</p><h2 id="modalTitle">${de ? 'Anleitung' : 'Instructions'}</h2></div><button type="button" id="close-instructions" class="dsb-dialog-close" aria-label="${de ? 'Anleitung schließen' : 'Close instructions'}">×</button></div>
        <div id="modalDescription" class="dsb-dialog-body">
            <p>${de ? `Sie sehen oder hören eine Folge einzelner Ziffern. ${copy.shortRule}` : `You will see or hear one digit at a time. ${copy.shortRule}`}</p>
            <p id="correction-instructions">${config.correction_policy === 'no_correction'
                ? (de ? 'Wählen Sie jede Ziffer sorgfältig aus. Jede Auswahl ist endgültig.' : 'Select each digit carefully. Each selection is final.')
                : (de ? 'Wählen Sie die Ziffern mit den Zahlentasten auf dem Bildschirm. Sie können die letzte Ziffer löschen oder die Antwort leeren.' : 'Select the digits using the number buttons on the screen. You can delete the last digit or clear the response.')}</p>
            <div class="dsb-example"><span>${de ? 'Beispiel' : 'Example'}</span><strong>6 · 8 · 2</strong><span>→ ${copy.exampleAnswer}</span></div>
            <p>${de ? 'In der Übung erfahren Sie, ob Ihre Antwort richtig war. Bei der eigentlichen Aufgabe erhalten Sie kein Feedback. Bleiben Sie auf dieser Seite, während die Ziffern gezeigt oder vorgelesen werden.' : 'During practice, you will see whether your answer was correct. No feedback is shown during the task. Stay on this page while the digits are shown or read aloud.'}</p>
        </div>
        <button type="button" id="acknowledge-instructions" class="dsb-button dsb-button-primary dsb-dialog-action">${de ? 'Alles klar' : 'Got it'}</button>
    </dialog>
</div>
</form>`;
    }

    function resolveRoot(target) {
        if (!root.document) throw new Error('DSBStandalone.mount needs a browser document');
        const element = typeof target === 'string'
            ? root.document.querySelector(target)
            : target;
        if (!element || typeof element.innerHTML !== 'string') {
            throw new Error('The standalone task root was not found');
        }
        return element;
    }

    function ensureStyle(href) {
        if (!href) return Promise.resolve();
        const existing = root.document.querySelector(
            'link[data-dsb-standalone-style]'
        );
        if (existing?.sheet || existing?.dataset?.dsbStyleLoaded === 'true') {
            return Promise.resolve();
        }
        if (styleLoadPromise) return styleLoadPromise;
        const link = existing || root.document.createElement('link');
        if (!existing) {
            link.rel = 'stylesheet';
            link.href = href;
            link.dataset.dsbStandaloneStyle = 'true';
        }
        let pendingStyleLoad;
        pendingStyleLoad = new Promise((resolve, reject) => {
            link.addEventListener('load', () => {
                link.dataset.dsbStyleLoaded = 'true';
                resolve();
            }, {once: true});
            link.addEventListener('error', () => {
                if (styleLoadPromise === pendingStyleLoad) {
                    styleLoadPromise = null;
                }
                link.remove?.();
                reject(new Error(`Could not load ${href}`));
            }, {once: true});
        });
        styleLoadPromise = pendingStyleLoad;
        if (!existing) root.document.head.appendChild(link);
        return pendingStyleLoad;
    }

    function loadScript(src, marker) {
        return new Promise((resolve, reject) => {
            if (marker()) {
                resolve();
                return;
            }
            const script = root.document.createElement('script');
            script.src = src;
            script.async = false;
            script.addEventListener('load', resolve, {once: true});
            script.addEventListener('error', () => {
                reject(new Error(`Could not load ${src}`));
            }, {once: true});
            root.document.head.appendChild(script);
        });
    }

    function stateFromEnvelope(envelope) {
        const payload = envelope.payload;
        return {
            rounds: jsonClone(payload.round_data_json),
            events: jsonClone(payload.event_data_json),
            runtime_metadata: jsonClone(payload.runtime_metadata_json),
            quality_flags: jsonClone(payload.quality_flags_json),
            protocol_outcome: jsonClone(payload.protocol_outcome_json),
            checkpoint_snapshot_id: envelope.snapshot_id
        };
    }

    function storageRecord(config, state) {
        return {
            schema: 'dsb-standalone-checkpoint-v1',
            config: jsonClone(config),
            initial_state: jsonClone(state)
        };
    }

    function clearStoredState(storageKey) {
        if (typeof storageKey !== 'string' || !storageKey) {
            throw new Error('Provide the browser storage key to clear');
        }
        try {
            root.localStorage.removeItem(storageKey);
        } catch (_error) {
            throw new Error(`Saved task data for "${storageKey}" could not be cleared`);
        }
    }

    function readStoredState(storageKey, config) {
        if (!storageKey) return null;
        let serialized;
        try {
            serialized = root.localStorage.getItem(storageKey);
        } catch (_error) {
            throw new Error(`Saved task data for "${storageKey}" could not be read`);
        }
        if (!serialized) return null;
        let saved;
        try {
            saved = JSON.parse(serialized);
        } catch (_error) {
            throw new Error(
                `Saved task data for "${storageKey}" cannot be read. Clear this key before starting again.`
            );
        }
        if (
            saved?.schema !== 'dsb-standalone-checkpoint-v1'
            || JSON.stringify(saved.config) !== JSON.stringify(config)
        ) {
            throw new Error(
                `The saved task data for "${storageKey}" were created with different settings. Clear this key or use a new one.`
            );
        }
        return normalizeInitialState(saved.initial_state);
    }

    function parseOutput(id, fallback) {
        const field = root.document.getElementById(id);
        if (!field) return fallback;
        if (JSON_OUTPUT_FIELDS.has(id)) {
            try {
                return JSON.parse(field.value);
            } catch (_error) {
                return fallback;
            }
        }
        if (id === 'correct_by_round') return field.value;
        const number = Number(field.value);
        return Number.isFinite(number) ? number : fallback;
    }

    async function mount(options = {}) {
        if (activeMount || root.DSBHost || root.document?.getElementById('dsb-app')) {
            throw new Error('Only one DSB task can run on a page');
        }
        const rootElement = resolveRoot(options.root);
        await loadScript(
            options.coreUrl || releaseAsset('dsb_core.js'),
            () => Boolean(root.DSBCore)
        );
        const requestedSequenceSource = String(
            options.config?.sequence_source ?? 'generated'
        ).trim().toLowerCase();
        if (requestedSequenceSource === 'parallel_form') {
            await loadScript(
                options.parallelFormBankUrl
                    || releaseAsset('data/dsb_parallel_forms_v1.js'),
                () => Boolean(root.DSBParallelFormBankV1)
            );
        }
        const requestedPresentationMode = String(
            options.config?.presentation_mode ?? 'dual'
        ).trim().toLowerCase();
        if (['recorded_audio', 'dual_recorded_audio'].includes(requestedPresentationMode)) {
            await loadScript(
                options.recordedAudioUrl || releaseAsset('dsb_recorded_audio.js'),
                () => Boolean(root.DSBRecordedAudio)
            );
        }
        const config = createConfig(options.config);
        const storageKey = options.storageKey
            ? String(options.storageKey)
            : '';
        const saveCheckpoint = options.saveCheckpoint;
        const checkpointSaveTimeoutMs = checkedInteger(
            options,
            'checkpointSaveTimeoutMs',
            3000,
            1000,
            3500
        );
        const completionTimeoutMs = checkedInteger(
            options,
            'completionTimeoutMs',
            15000,
            1000,
            60000
        );
        if (!storageKey && typeof saveCheckpoint !== 'function') {
            throw new Error('Provide storageKey or saveCheckpoint before starting the task');
        }
        if (storageKey && typeof saveCheckpoint === 'function') {
            throw new Error('Use storageKey or saveCheckpoint, not both');
        }
        if (storageKey && options.initialState !== undefined) {
            throw new Error('Use storageKey or initialState, not both');
        }
        if (typeof options.onComplete !== 'function') {
            throw new Error('Provide onComplete to store or pass on the final results');
        }
        if (options.onError !== undefined && typeof options.onError !== 'function') {
            throw new Error('onError must be a function');
        }
        let initialState = options.initialState !== undefined
            ? normalizeInitialState(options.initialState)
            : readStoredState(storageKey, config) || emptyState();
        let checkpointReceiver = null;
        let submissionReceiver = null;
        let lastAcceptedSnapshotId = initialState.checkpoint_snapshot_id;
        let latestState = jsonClone(initialState);
        let completionFinished = false;
        let completionRunning = false;
        let completionFailed = false;
        let checkpointSaving = false;
        let pendingCheckpoint = null;

        async function callCheckpointSink(envelope) {
            const controller = typeof root.AbortController === 'function'
                ? new root.AbortController()
                : null;
            let timeoutId = null;
            const timeout = new Promise((_resolve, reject) => {
                timeoutId = root.setTimeout(() => {
                    controller?.abort();
                    reject(new Error('checkpoint_save_timeout'));
                }, checkpointSaveTimeoutMs);
            });
            try {
                return await Promise.race([
                    Promise.resolve().then(() => saveCheckpoint(
                        jsonClone(envelope),
                        {signal: controller?.signal || null}
                    )),
                    timeout
                ]);
            } finally {
                if (timeoutId !== null) root.clearTimeout(timeoutId);
            }
        }

        async function callCompletionSink(result) {
            const controller = typeof root.AbortController === 'function'
                ? new root.AbortController()
                : null;
            let timeoutId = null;
            const timeout = new Promise((_resolve, reject) => {
                timeoutId = root.setTimeout(() => {
                    controller?.abort();
                    reject(new Error('completion_timeout'));
                }, completionTimeoutMs);
            });
            try {
                return await Promise.race([
                    Promise.resolve().then(() => options.onComplete(
                        jsonClone(result),
                        {signal: controller?.signal || null}
                    )),
                    timeout
                ]);
            } finally {
                if (timeoutId !== null) root.clearTimeout(timeoutId);
            }
        }

        async function storeCheckpoint(envelope) {
            try {
                if (
                    !envelope
                    || envelope.type !== 'dsb_snapshot'
                    || !Number.isInteger(envelope.snapshot_id)
                    || envelope.snapshot_id <= lastAcceptedSnapshotId
                ) {
                    throw new Error('invalid_or_stale_snapshot');
                }
                const nextState = stateFromEnvelope(envelope);
                let storedAt = 'browser_storage';
                if (typeof saveCheckpoint === 'function') {
                    const response = await callCheckpointSink(envelope);
                    if (response !== true && response?.stored !== true) {
                        throw new Error(response?.reason || 'checkpoint_not_stored');
                    }
                    storedAt = response?.stored_at || 'standalone_host';
                }
                if (storageKey) {
                    const storedState = readStoredState(storageKey, config);
                    if (
                        storedState
                        && storedState.checkpoint_snapshot_id >= envelope.snapshot_id
                    ) {
                        throw new Error('invalid_or_stale_snapshot');
                    }
                    root.localStorage.setItem(
                        storageKey,
                        JSON.stringify(storageRecord(config, nextState))
                    );
                }
                latestState = nextState;
                initialState = nextState;
                lastAcceptedSnapshotId = envelope.snapshot_id;
                checkpointReceiver({
                    type: 'dsb_snapshot_ack',
                    snapshot_id: envelope.snapshot_id,
                    stored: true,
                    stored_at: storedAt
                });
            } catch (error) {
                checkpointReceiver({
                    type: 'dsb_snapshot_rejected',
                    snapshot_id: envelope?.snapshot_id,
                    stored: false,
                    reason: error?.message || 'checkpoint_not_stored',
                    last_accepted_snapshot_id: lastAcceptedSnapshotId
                });
            }
        }

        function drainCheckpointQueue() {
            if (checkpointSaving || !pendingCheckpoint) return;
            const envelope = pendingCheckpoint;
            pendingCheckpoint = null;
            checkpointSaving = true;
            storeCheckpoint(envelope).finally(() => {
                checkpointSaving = false;
                drainCheckpointQueue();
            });
        }

        const host = {
            readBootstrap() {
                return {config, initialState: jsonClone(initialState)};
            },

            canCheckpoint() {
                return true;
            },

            usesNativeFormSubmission() {
                return false;
            },

            sendCheckpoint(envelope) {
                pendingCheckpoint = jsonClone(envelope);
                drainCheckpointQueue();
            },

            setCheckpointReceiver(receiver) {
                checkpointReceiver = receiver;
            },

            setSubmissionReceiver(receiver) {
                submissionReceiver = receiver;
            }
        };

        rootElement.innerHTML = createMarkup(config);
        try {
            await ensureStyle(options.styleUrl || releaseAsset('styles_general.css'));
            root.DSBHost = Object.freeze(host);
            activeMount = rootElement;
            await loadScript(
                options.runtimeUrl || releaseAsset('scripts_digits_task.js'),
                () => false
            );
        } catch (error) {
            activeMount = null;
            delete root.DSBHost;
            rootElement.innerHTML = '';
            throw error;
        }

        function getResults() {
            return {
                config: jsonClone(config),
                rounds: parseOutput('round_data_json', []),
                events: parseOutput('event_data_json', []),
                runtime_metadata: parseOutput('runtime_metadata_json', {}),
                quality_flags: parseOutput('quality_flags_json', {}),
                protocol_outcome: parseOutput('protocol_outcome_json', {}),
                submission_snapshot_id: parseOutput('submission_snapshot_id', 0),
                summary: {
                    score_digits: parseOutput('score_digits', 0),
                    n_correct: parseOutput('n_correct', 0),
                    highest_digits: parseOutput('highest_digits', 0),
                    correct_by_round: parseOutput('correct_by_round', ''),
                    first_fail_round: parseOutput('first_fail_round', 0),
                    avg_rt: parseOutput('avg_rt', 0),
                    total_time: parseOutput('total_time', 0),
                    max_streak: parseOutput('max_streak', 0),
                    completed_task_rounds: parseOutput('completed_task_rounds', 0),
                    timed_out_rounds: parseOutput('timed_out_rounds', 0),
                    focus_loss_count: parseOutput('focus_loss_count', 0),
                    protocol_span_estimate: parseOutput('protocol_span_estimate', 0)
                }
            };
        }

        const form = rootElement.querySelector('#dsb-standalone-form');
        const continueButton = form.querySelector('#next_button');
        root.addEventListener('beforeunload', (event) => {
            if (!completionRunning && !completionFailed) return;
            event.preventDefault();
            event.returnValue = '';
        });
        form.addEventListener('submit', async (event) => {
            if (event.defaultPrevented) return;
            event.preventDefault();
            if (completionFinished || completionRunning) return;
            completionRunning = true;
            completionFailed = false;
            continueButton.disabled = true;
            submissionReceiver?.({type: 'dsb_submission_started'});
            const result = getResults();
            try {
                await callCompletionSink(result);
            } catch (error) {
                completionRunning = false;
                completionFailed = true;
                continueButton.disabled = false;
                submissionReceiver?.({type: 'dsb_submission_failed'});
                const alert = root.document.getElementById('task-alert');
                alert.textContent = config.language === 'de'
                    ? 'Ihre Ergebnisse konnten nicht übermittelt werden. Bitte versuchen Sie es erneut.'
                    : 'We could not submit your results. Please try again.';
                alert.hidden = false;
                if (typeof options.onError === 'function') {
                    options.onError(error);
                }
                return;
            }
            completionRunning = false;
            completionFinished = true;
            submissionReceiver?.({type: 'dsb_submission_complete'});
            const finalResult = getResults();
            try {
                if (typeof root.CustomEvent === 'function') {
                    rootElement.dispatchEvent(new root.CustomEvent('dsb:complete', {
                        detail: jsonClone(finalResult)
                    }));
                }
            } catch (_error) {
                // The result handoff already succeeded. An optional notification
                // must not enable a second submission.
            }
        });

        return Object.freeze({
            config,
            getResults,
            getSnapshot() {
                return jsonClone(latestState);
            },
            clearStoredState() {
                if (storageKey) clearStoredState(storageKey);
            }
        });
    }

    return Object.freeze({
        version: VERSION,
        clearStoredState,
        createConfig,
        emptyState,
        mount
    });
}));
