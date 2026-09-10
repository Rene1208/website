(function () {
    'use strict';

    const core = window.DSBCore;
    if (!core) throw new Error('DSBCore failed to load');
    const host = window.DSBHost;
    if (!host) throw new Error('DSBHost failed to load');
    const bootstrap = host.readBootstrap();
    const config = bootstrap.config;
    const initialState = bootstrap.initialState;
    if (!config || typeof config !== 'object') {
        throw new Error('The DSB task configuration is missing');
    }
    const computedProtocolFingerprint = core.protocolFingerprint(config);
    if (
        computedProtocolFingerprint.algorithm !== config.protocol_fingerprint_algorithm
        || computedProtocolFingerprint.id !== config.protocol_fingerprint_id
    ) {
        throw new Error('The task protocol fingerprint does not match its settings');
    }
    const language = config.language === 'de' ? 'de' : 'en';
    const pageLoadedPerf = performance.now();
    const pageLoadedEpoch = Date.now();
    const rng = core.createSeededRng(config.sequence_seed);
    const MAX_EVENTS = Number(config.client_event_record_limit);
    const MAX_ROUNDS = Number(config.client_round_record_limit);
    const EVENT_BYTE_LIMIT = Number(config.client_event_log_byte_limit);
    const FIELD_BYTE_LIMIT = Number(config.telemetry_field_byte_limit);
    const FIELD_WARNING_BYTES = Number(config.telemetry_warning_bytes);
    const LIVE_SNAPSHOT_BYTE_LIMIT = Number(config.live_snapshot_byte_limit);
    const LIVE_SNAPSHOT_WARNING_BYTES = Number(
        config.live_snapshot_warning_bytes
    );
    const TIMEOUT_ANNOUNCEMENT_MS = 500;
    const TERMINAL_ACK_TIMEOUT_MS = 8000;
    const RESIZE_DEBOUNCE_MS = 350;
    const MAX_TECHNICAL_ERROR_EVENTS_PER_TYPE = 10;
    const MAX_BROWSER_EVENT_DETAILS_PER_TYPE = 50;
    const MAX_PROCESS_EVENT_COUNT_PER_ROUND = 10_000;
    const MAX_RECORDED_RESPONSE_INTERVALS = 500;
    const RECORDED_AUDIO_ERROR_CODES = new Set([
        'audio_digit_missing',
        'audio_fetch_failed',
        'audio_hash_mismatch',
        'audio_media_load_failed',
        'audio_media_playback_failed',
        'audio_not_supported',
        'audio_play_rejected',
        'audio_playback_aborted',
        'audio_playback_timeout',
        'audio_preload_timeout',
        'audio_read_failed',
        'audio_unlock_before_preload',
        'audio_unlock_rejected',
        'audio_verification_not_supported'
    ]);
    const recordedAudioErrorCode = (error, fallback) => (
        RECORDED_AUDIO_ERROR_CODES.has(error?.code) ? error.code : fallback
    );
    const BROWSER_EVENT_DETAIL_TYPES = [
        'visibility_change',
        'window_blur',
        'window_focus',
        'page_hide',
        'page_show',
        'browser_reported_network_change',
        'viewport_resize'
    ];
    const speechAudioEnabled = config.presentation_mode === 'speech_synthesis'
        || (config.presentation_mode === 'dual' && config.tts_volume > 0);
    const recordedAudioEnabled = ['recorded_audio', 'dual_recorded_audio'].includes(
        config.presentation_mode
    );
    const recordedAudioApi = window.DSBRecordedAudio || null;
    if (recordedAudioEnabled && !recordedAudioApi) {
        throw new Error('The recorded-audio player failed to load');
    }
    const recordedAudioPlayer = recordedAudioEnabled
        ? recordedAudioApi.createPlayer(config, {
            Audio: window.Audio,
            Blob: window.Blob,
            createObjectURL: window.URL?.createObjectURL?.bind(window.URL),
            fetch: window.fetch?.bind(window),
            revokeObjectURL: window.URL?.revokeObjectURL?.bind(window.URL),
            setTimeout: window.setTimeout.bind(window),
            clearTimeout: window.clearTimeout.bind(window)
        })
        : null;
    let recordedAudioReady = !recordedAudioEnabled;
    let recordedAudioPreloadError = null;
    const correctionPolicy = config.correction_policy === 'no_correction'
        ? 'no_correction'
        : 'editable';
    const VIEWPORT_MARGIN_PX = 12;
    const LAYOUT_SETTLE_PASSES = 3;
    const UI_TRANSITION_TIMEOUT_BUFFER_MS = 100;

    const blankBlockedAttemptCounts = () => ({
        keyboard_digit: 0,
        keyboard_correction: 0,
        keyboard_submit: 0,
        keyboard_other_printable: 0,
        paste: 0,
        drop: 0,
        non_pointer_activation: 0,
        untrusted_activation: 0
    });
    const blankPointerTypeCounts = () => ({
        mouse: 0,
        touch: 0,
        pen: 0,
        unknown: 0
    });
    const blankBrowserEventDetailCounts = () => Object.fromEntries(
        BROWSER_EVENT_DETAIL_TYPES.map((type) => [type, 0])
    );
    const blankBrowserEventTruncationFlags = () => Object.fromEntries(
        BROWSER_EVENT_DETAIL_TYPES.map((type) => [type, false])
    );
    const boundedCount = (value, maximum = 1_000_000) => {
        const parsed = Number(value);
        return Number.isInteger(parsed) && parsed >= 0
            ? Math.min(parsed, maximum)
            : 0;
    };
    const normalizedBlockedAttemptCounts = (source) => {
        const normalized = blankBlockedAttemptCounts();
        if (!source || typeof source !== 'object') return normalized;
        Object.keys(normalized).forEach((key) => {
            normalized[key] = boundedCount(
                source[key],
                MAX_PROCESS_EVENT_COUNT_PER_ROUND
            );
        });
        return normalized;
    };
    const normalizedPointerTypeCounts = (source) => {
        const normalized = blankPointerTypeCounts();
        if (!source || typeof source !== 'object') return normalized;
        Object.keys(normalized).forEach((key) => {
            normalized[key] = boundedCount(
                source[key],
                MAX_PROCESS_EVENT_COUNT_PER_ROUND
            );
        });
        return normalized;
    };
    const addCountMaps = (target, source) => {
        Object.keys(target).forEach((key) => {
            target[key] += boundedCount(source?.[key]);
        });
        return target;
    };

    const text = {
        de: {
            practice: 'Übungsrunde',
            task: 'Aufgabenrunde',
            ready: 'Bereit?',
            startPractice: 'Übungsrunde starten',
            nextPractice: 'Nächste Übungsrunde starten',
            startTask: 'Aufgabe starten',
            nextTaskRound: 'Nächste Aufgabenrunde starten',
            getReady: 'Gleich geht es los …',
            remember: 'Merken Sie sich die Ziffern …',
            listen: 'Genau zuhören …',
            respond: 'Wählen Sie jetzt Ihre Antwort aus.',
            digitsEntered: '{count} Ziffern eingegeben',
            completeResponse: 'Bitte wählen Sie genauso viele Ziffern aus, wie Sie gesehen oder gehört haben.',
            timeout: 'Die Zeit ist um.',
            completed: 'Geschafft',
            progress: 'Aufgabenrunde {current}',
            practiceProgress: 'Übungsrunde {current}',
            correctPracticeTitle: 'Richtig!',
            correctPracticeMessage: 'Das war genau richtig.',
            wrongPracticeTitle: 'Noch nicht ganz',
            wrongPracticeMessage: 'Hier ist die richtige Reihenfolge.',
            focusWarning: 'Bitte lassen Sie diese Seite bis zum Ende der Aufgabe geöffnet und im Vordergrund.',
            hiddenStart: 'Kehren Sie zu dieser Seite zurück, bevor Sie starten.',
            speechUnavailable: 'Die Sprachausgabe ist in diesem Browser nicht verfügbar. Versuchen Sie einen anderen Browser oder wenden Sie sich an die Studienleitung.',
            audioLoading: 'Der Ton wird vorbereitet …',
            recordedAudioUnavailable: 'Der Ton konnte nicht geladen werden. Versuchen Sie es erneut oder wenden Sie sich an die Studienleitung.',
            recordedAudioTapRequired: 'Bitte starten Sie die Runde durch Antippen oder Anklicken der Schaltfläche.',
            confirm: 'Antwort bestätigen',
            remaining: 'Noch {seconds} Sekunden.',
            completionMessage: 'Sie sind fertig. Vielen Dank.',
            resumed: 'Willkommen zurück. Die unterbrochene Runde wird nicht gewertet.',
            telemetryWarning: 'Bitte fahren Sie fort, ohne diese Seite zu schließen oder neu zu laden.',
            telemetryLimit: 'Die Aufgabe wurde beendet. Wählen Sie Weiter.',
            checkpointRejected: 'Ihr letzter Fortschritt konnte nicht gespeichert werden. Lassen Sie diese Seite geöffnet und fahren Sie fort.',
            finishSafely: 'Aufgabe abschließen',
            savingFinal: 'Die Aufgabe wird abgeschlossen … Bitte lassen Sie diese Seite geöffnet.',
            savedFinal: 'Alles erledigt. Wählen Sie Weiter.',
            formFallback: 'Die Aufgabe konnte nicht automatisch abgeschlossen werden. Wählen Sie Weiter und lassen Sie diese Seite geöffnet, bis die nächste Seite erscheint.',
            presentationFailed: 'Der Ton wurde vor Ende der Runde unterbrochen. Diese Runde wird nicht gewertet. Wählen Sie Weiter.',
            stalePageTitle: 'Seite neu laden',
            stalePage: 'Ihr gespeicherter Stand hat sich geändert. Laden Sie diese Seite neu, um fortzufahren.',
            staleClientPage: 'Diese Aufgabe ist in einem anderen Tab geöffnet. Arbeiten Sie dort weiter oder laden Sie diese Seite neu.',
            editableResponseHelp: 'Wählen Sie die Ziffern mit den Zahlentasten auf dem Bildschirm. Mit Löschen entfernen Sie die letzte Ziffer; mit Leeren beginnen Sie die Antwort neu.',
            fixedResponseHelp: 'Wählen Sie jede Ziffer sorgfältig aus. Jede Auswahl ist endgültig.'
        },
        en: {
            practice: 'Practice round',
            task: 'Task round',
            ready: 'Ready when you are',
            startPractice: 'Start practice round',
            nextPractice: 'Start next practice round',
            startTask: 'Start task',
            nextTaskRound: 'Start next task round',
            getReady: 'Get ready …',
            remember: 'Remember the digits …',
            listen: 'Listen carefully …',
            respond: 'Select your answer.',
            digitsEntered: '{count} digits entered',
            completeResponse: 'Please select the same number of digits as you saw or heard.',
            timeout: 'Time is up.',
            completed: "You're finished",
            progress: 'Task round {current}',
            practiceProgress: 'Practice round {current}',
            correctPracticeTitle: 'Correct!',
            correctPracticeMessage: 'That was exactly right.',
            wrongPracticeTitle: 'Not quite',
            wrongPracticeMessage: 'Here is the correct sequence.',
            focusWarning: 'Please keep this page open and visible until the task ends.',
            hiddenStart: 'Return to this page before you start.',
            speechUnavailable: 'Sound is not available in this browser. Try another browser or contact the study team.',
            audioLoading: 'Preparing the sound …',
            recordedAudioUnavailable: 'The sound could not be loaded. Try again or contact the study team.',
            recordedAudioTapRequired: 'Please start the round by tapping or clicking the button.',
            confirm: 'Confirm answer',
            remaining: '{seconds} seconds left.',
            completionMessage: "You're finished. Thank you.",
            resumed: 'Welcome back. The interrupted round will not count.',
            telemetryWarning: 'Please continue without closing or refreshing this page.',
            telemetryLimit: 'The task has stopped. Select Continue.',
            checkpointRejected: "We couldn't save your latest progress. Keep this page open and continue.",
            finishSafely: 'Finish task',
            savingFinal: 'Finishing up … Please keep this page open.',
            savedFinal: "You're all set. Select Continue.",
            formFallback: "We couldn't finish automatically. Select Continue and keep this page open until the next page appears.",
            presentationFailed: 'The sound stopped before the round finished. This round will not count. Select Continue.',
            stalePageTitle: 'Reload this page',
            stalePage: 'Your saved progress changed. Reload this page to continue.',
            staleClientPage: 'This task is open in another tab. Continue there, or reload this page.',
            editableResponseHelp: 'Select the digits using the number buttons on the screen. Delete removes the last digit; Clear starts the response again.',
            fixedResponseHelp: 'Select each digit carefully. Each selection is final.'
        }
    }[language];

    const element = (id) => {
        const found = document.getElementById(id);
        if (!found) throw new Error(`Missing required element #${id}`);
        return found;
    };

    const dom = {
        app: element('dsb-app'),
        taskStage: element('task-stage'),
        arrPrint: element('arrPrint'),
        audioCue: element('audio-cue'),
        stimulusFrame: element('stimulus-frame'),
        taskStatus: element('task-status'),
        taskAlert: element('task-alert'),
        taskHeading: element('task-heading'),
        phaseLabel: element('phase-label'),
        responsePanel: element('response-panel'),
        responseHelp: element('response-help'),
        correctionInstructions: element('correction-instructions'),
        digitInput: element('digit_input'),
        responseCounter: element('response-counter'),
        start: element('start'),
        confirm: element('enter_digits'),
        deleteDigit: element('delete-digit'),
        clearDigits: element('clear-digits'),
        zeroKey: element('zero-key'),
        digitKeys: Array.from(document.querySelectorAll('[data-digit]')),
        instructions: element('instructions'),
        modal: element('InstructionsModal'),
        closeInstructions: element('close-instructions'),
        acknowledgeInstructions: element('acknowledge-instructions'),
        feedbackModal: element('PracticeFeedbackModal'),
        feedbackIcon: element('practice-feedback-icon'),
        feedbackTitle: element('practice-feedback-title'),
        feedbackMessage: element('practice-feedback-message'),
        feedbackAnswer: element('practice-feedback-answer'),
        feedbackContinue: element('practice-feedback-continue'),
        progress: element('task-progress'),
        progressFill: element('progress-fill'),
        progressText: element('progress-text'),
        next: element('next_button'),
        reloadTask: element('reload-task')
    };

    const hiddenFieldIds = [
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
    const hidden = Object.fromEntries(hiddenFieldIds.map((id) => [id, element(id)]));

    const priorRuntimeMetadata = initialState.runtime_metadata
        && typeof initialState.runtime_metadata === 'object'
        ? initialState.runtime_metadata
        : {};
    const initialEvents = Array.isArray(initialState.events)
        ? initialState.events
            .filter((event) => event && typeof event === 'object')
            .slice(0, MAX_EVENTS)
        : [];
    const historicalRounds = Array.isArray(initialState.rounds)
        ? initialState.rounds
            .filter((round) => round && typeof round === 'object')
            .slice(0, MAX_ROUNDS)
        : [];
    const pendingPracticeFeedbackRoundId =
        typeof priorRuntimeMetadata.practice_feedback_pending_round_id === 'string'
            ? priorRuntimeMetadata.practice_feedback_pending_round_id
            : null;
    const pendingPracticeFeedbackRound = pendingPracticeFeedbackRoundId
        ? historicalRounds.find((round) => (
            round.round_id === pendingPracticeFeedbackRoundId
            && round.phase === 'practice'
            && round.status === 'completed'
            && typeof round.correct === 'boolean'
            && Array.isArray(round.target_digits)
        )) || null
        : null;
    const newlyInterruptedRoundIds = core.markInterruptedRoundsForReload(
        historicalRounds,
        new Date(pageLoadedEpoch).toISOString()
    );

    let seedReplayMismatchCount = 0;
    historicalRounds.forEach((round) => {
        const span = Number(round.span);
        if (!Number.isInteger(span) || span < 1) return;
        const phase = round.phase === 'practice' ? 'practice' : 'task';
        const scheduledNumber = Number(
            phase === 'practice'
                ? round.practice_round_number
                : round.task_round_number
        );
        if (!Number.isInteger(scheduledNumber) || scheduledNumber < 1) return;
        const replayed = core.sequenceForRound(
            config,
            phase,
            scheduledNumber,
            span,
            rng
        );
        if (
            Array.isArray(round.stimulus_digits)
            && (
                replayed.length !== round.stimulus_digits.length
                || replayed.some((digit, index) => digit !== round.stimulus_digits[index])
            )
        ) seedReplayMismatchCount += 1;
    });

    const navigationEntry = typeof performance.getEntriesByType === 'function'
        ? performance.getEntriesByType('navigation')[0]
        : null;
    const navigationType = ['navigate', 'reload', 'back_forward', 'prerender'].includes(
        navigationEntry?.type
    ) ? navigationEntry.type : 'unknown';
    const browserReportedOnline = typeof navigator.onLine === 'boolean'
        ? navigator.onLine
        : null;

    const runtimeMetadata = {
        schema_version: config.telemetry_schema_version,
        collection_level: config.runtime_metadata_level,
        first_page_loaded_at: priorRuntimeMetadata.first_page_loaded_at
            || priorRuntimeMetadata.page_loaded_at
            || new Date(pageLoadedEpoch).toISOString(),
        page_loaded_at: new Date(pageLoadedEpoch).toISOString(),
        page_load_count: Number(priorRuntimeMetadata.page_load_count || 0) + 1,
        resumed_from_server_snapshot: historicalRounds.length > 0 || initialEvents.length > 0,
        recovered_round_records: historicalRounds.length,
        newly_interrupted_round_ids: newlyInterruptedRoundIds,
        navigation_type: navigationType,
        browser_reported_online_at_load: browserReportedOnline,
        browser_reported_online_last: browserReportedOnline,
        speech_synthesis_supported: 'speechSynthesis' in window,
        recorded_audio_supported: typeof window.Audio === 'function'
            || typeof Audio === 'function',
        live_snapshot_failures: boundedCount(
            priorRuntimeMetadata.live_snapshot_failures
        ),
        invalid_live_response_count: boundedCount(
            priorRuntimeMetadata.invalid_live_response_count
        )
    };
    if (pendingPracticeFeedbackRound) {
        runtimeMetadata.practice_feedback_pending_round_id =
            pendingPracticeFeedbackRound.round_id;
    }
    if (speechAudioEnabled) {
        runtimeMetadata.selected_speech_voice = null;
    }
    if (['minimal', 'standard'].includes(config.runtime_metadata_level)) {
        Object.assign(runtimeMetadata, {
            reduced_motion_requested: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
            increased_contrast_requested: window.matchMedia('(prefers-contrast: more)').matches
        });
    }
    if (config.runtime_metadata_level === 'standard') {
        Object.assign(runtimeMetadata, {
            user_agent: navigator.userAgent,
            browser_language: navigator.language || null,
            browser_languages: navigator.languages ? Array.from(navigator.languages) : [],
            platform: navigator.userAgentData?.platform || navigator.platform || null,
            mobile_user_agent_hint: navigator.userAgentData?.mobile ?? null,
            hardware_concurrency: navigator.hardwareConcurrency || null,
            max_touch_points: navigator.maxTouchPoints || 0,
            screen_width: window.screen?.width || null,
            screen_height: window.screen?.height || null,
            viewport_width: window.innerWidth,
            viewport_height: window.innerHeight,
            viewport_width_min: Math.min(
                boundedCount(priorRuntimeMetadata.viewport_width_min) || window.innerWidth,
                window.innerWidth
            ),
            viewport_width_max: Math.max(
                boundedCount(priorRuntimeMetadata.viewport_width_max),
                window.innerWidth
            ),
            viewport_height_min: Math.min(
                boundedCount(priorRuntimeMetadata.viewport_height_min) || window.innerHeight,
                window.innerHeight
            ),
            viewport_height_max: Math.max(
                boundedCount(priorRuntimeMetadata.viewport_height_max),
                window.innerHeight
            ),
            viewport_resize_event_count: boundedCount(
                priorRuntimeMetadata.viewport_resize_event_count
            ),
            device_pixel_ratio: window.devicePixelRatio || 1,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || null,
            timezone_offset_minutes: new Date().getTimezoneOffset()
        });
    }

    const completedTaskRounds = historicalRounds.filter((round) => (
        round.phase === 'task' && round.status === 'completed'
    ));
    const roundStarts = historicalRounds
        .filter((round) => round.phase === 'task')
        .map((round) => Number(round.round_started_epoch_ms))
        .filter(Number.isFinite);
    const roundEnds = completedTaskRounds
        .map((round) => Number(round.submitted_epoch_ms))
        .filter(Number.isFinite);
    const priorQualityFlags = initialState.quality_flags
        && typeof initialState.quality_flags === 'object'
        ? initialState.quality_flags
        : {};
    const initialBlockedAttemptCounts = historicalRounds.reduce(
        (counts, round) => addCountMaps(
            counts,
            normalizedBlockedAttemptCounts(round.blocked_input_attempts)
        ),
        blankBlockedAttemptCounts()
    );
    const initialPointerTypeCounts = historicalRounds.reduce(
        (counts, round) => addCountMaps(
            counts,
            normalizedPointerTypeCounts(round.response_pointer_types)
        ),
        blankPointerTypeCounts()
    );
    const initialBrowserEventDetailCounts = initialEvents.reduce(
        (counts, event) => {
            if (Object.hasOwn(counts, event.type)) {
                counts[event.type] = Math.min(
                    counts[event.type] + 1,
                    MAX_BROWSER_EVENT_DETAILS_PER_TYPE
                );
            }
            return counts;
        },
        blankBrowserEventDetailCounts()
    );
    const priorBrowserEventTruncationFlags = (
        priorQualityFlags.browser_event_details_truncated_by_type
        && typeof priorQualityFlags.browser_event_details_truncated_by_type === 'object'
    )
        ? priorQualityFlags.browser_event_details_truncated_by_type
        : {};
    const initialBrowserEventTruncationFlags = Object.fromEntries(
        BROWSER_EVENT_DETAIL_TYPES.map((type) => [
            type,
            priorBrowserEventTruncationFlags[type] === true
        ])
    );
    const initialEventBytes = core.utf8ByteLength(JSON.stringify(initialEvents));
    const initialEventLimit = core.eventLogLimitStatus(
        initialEvents.length,
        initialEventBytes,
        MAX_EVENTS,
        EVENT_BYTE_LIMIT
    );
    const hydratedTask = core.rehydrateTaskState(
        historicalRounds,
        config,
        priorQualityFlags
    );
    const guardStopped = hydratedTask.guard_stopped;
    const completedPracticeCount = hydratedTask.practice_completed;
    const hydratedProtocol = hydratedTask.protocol;
    const trustedCheckpointId = Number.isInteger(initialState.checkpoint_snapshot_id)
        && initialState.checkpoint_snapshot_id >= 0
        && initialState.checkpoint_snapshot_id <= 1_000_000
        ? initialState.checkpoint_snapshot_id
        : 0;
    const clientCheckpointId = Number.isInteger(priorRuntimeMetadata.last_snapshot_sent_id)
        && priorRuntimeMetadata.last_snapshot_sent_id >= 0
        && priorRuntimeMetadata.last_snapshot_sent_id <= 1_000_000
        ? priorRuntimeMetadata.last_snapshot_sent_id
        : 0;

    const state = {
        mode: hydratedTask.mode,
        practice_completed: completedPracticeCount,
        protocol: hydratedProtocol,
        rounds: historicalRounds,
        events: initialEvents,
        current_round: null,
        round_counter: historicalRounds.length,
        task_completed: hydratedTask.task_completed,
        event_counter: initialEvents.reduce(
            (maximum, event) => Math.max(maximum, Number(event.event_id) || 0),
            0
        ),
        task_started_epoch_ms: roundStarts.length
            ? Math.min(...roundStarts)
            : null,
        task_started_perf_ms: null,
        task_ended_epoch_ms: hydratedTask.task_completed && roundEnds.length
            ? Math.max(...roundEnds)
            : null,
        response_timeout_id: null,
        response_countdown_id: null,
        telemetry_truncated: Boolean(priorQualityFlags.telemetry_truncated)
            || initialEventLimit.would_exceed,
        event_log_limit_reached: Boolean(priorQualityFlags.client_event_log_limit_reached)
            || initialEventLimit.capacity_reached,
        event_log_byte_count: initialEventBytes,
        browser_event_detail_counts: initialBrowserEventDetailCounts,
        browser_event_details_truncated_by_type:
            initialBrowserEventTruncationFlags,
        snapshot_warning_reached: Boolean(priorQualityFlags.client_snapshot_warning_reached),
        snapshot_hard_limit_reached: Boolean(
            priorQualityFlags.client_snapshot_hard_limit_reached
        ),
        round_record_limit_reached: Boolean(
            priorQualityFlags.client_round_record_limit_reached
        ) || historicalRounds.length >= MAX_ROUNDS,
        last_snapshot_byte_count: Number(
            priorQualityFlags.client_last_snapshot_byte_count || 0
        ),
        task_stopped_for_telemetry_guard: guardStopped,
        task_stopped_for_presentation_failure: hydratedTask.presentation_stopped,
        visibility_hidden_count: Math.max(
            boundedCount(priorQualityFlags.visibility_hidden_count),
            initialEvents.filter((event) => (
                event.type === 'visibility_change'
                && event.visibility_state === 'hidden'
            )).length
        ),
        window_blur_count: Math.max(
            boundedCount(priorQualityFlags.window_blur_count),
            initialEvents.filter((event) => event.type === 'window_blur').length
        ),
        pagehide_count: Math.max(
            boundedCount(priorQualityFlags.pagehide_count),
            initialEvents.filter((event) => event.type === 'page_hide').length
        ),
        pageshow_restore_count: Math.max(
            boundedCount(priorQualityFlags.pageshow_restore_count),
            initialEvents.filter((event) => (
                event.type === 'page_show' && event.persisted === true
            )).length
        ),
        browser_reported_network_change_count: Math.max(
            boundedCount(priorQualityFlags.browser_reported_network_change_count),
            initialEvents.filter((event) => (
                event.type === 'browser_reported_network_change'
            )).length
        ),
        browser_reported_offline_count: Math.max(
            boundedCount(priorQualityFlags.browser_reported_offline_count),
            initialEvents.filter((event) => (
                event.type === 'browser_reported_network_change'
                && event.browser_reported_online === false
            )).length
        ),
        technical_error_count: boundedCount(priorQualityFlags.technical_error_count),
        unhandled_rejection_count: boundedCount(
            priorQualityFlags.unhandled_rejection_count
        ),
        technical_error_events_truncated: Boolean(
            priorQualityFlags.technical_error_events_truncated
        ),
        speech_error_count: Number(priorQualityFlags.speech_error_count || 0),
        recorded_audio_error_count: Number(
            priorQualityFlags.recorded_audio_error_count || 0
        ),
        timer_overrun_count: Number(priorQualityFlags.timer_overrun_count || 0),
        correction_count: historicalRounds.reduce(
            (sum, round) => sum + Number(round.correction_count || 0),
            0
        ),
        input_method_counts: historicalRounds.reduce((counts, round) => {
            const methods = round.response_input_methods || {};
            counts.keyboard += Number(methods.keyboard || 0);
            counts.keypad += Number(methods.keypad || 0);
            counts.paste += Number(methods.paste || 0);
            return counts;
        }, {keyboard: 0, keypad: 0, paste: 0}),
        blocked_input_attempt_counts: initialBlockedAttemptCounts,
        response_pointer_type_counts: initialPointerTypeCounts,
        copy_attempt_count: historicalRounds.reduce(
            (sum, round) => sum + boundedCount(round.copy_attempt_count),
            0
        ),
        seed_replay_mismatch_count: seedReplayMismatchCount,
        snapshot_counter: Math.max(trustedCheckpointId, clientCheckpointId),
        snapshot_scheduled: false,
        snapshot_timeout_id: null,
        resize_timeout_id: null,
        resize_events_since_log: 0,
        terminal_snapshot_id: null,
        terminal_snapshot_acked: hydratedTask.task_completed,
        terminal_snapshot_fallback_required: false,
        terminal_snapshot_failure_reason: null,
        form_submission_started: false,
        response_timeout_announcement_pending: false,
        practice_feedback_round_id: pendingPracticeFeedbackRound?.round_id || null,
        practice_feedback_next_mode: null,
        terminal_ack_timeout_id: null,
        safe_reload_requested: false
    };

    function interpolate(template, values) {
        return template.replace(/\{(\w+)\}/g, (_, key) => String(values[key]));
    }

    function elapsedMs() {
        return Math.round((performance.now() - pageLoadedPerf) * 1000) / 1000;
    }

    function logEvent(type, details, persist) {
        const event = {
            schema_version: config.telemetry_schema_version,
            event_id: state.event_counter + 1,
            type,
            timestamp_iso: new Date().toISOString(),
            epoch_ms: Date.now(),
            page_elapsed_ms: elapsedMs(),
            round_id: state.current_round?.round_id || null,
            phase: state.current_round?.phase || null,
            ...details
        };
        const eventBytes = core.utf8ByteLength(JSON.stringify(event));
        const separatorBytes = state.events.length ? 1 : 0;
        const projectedBytes = state.event_log_byte_count + eventBytes + separatorBytes;
        const projectedLimit = core.eventLogLimitStatus(
            state.events.length + 1,
            projectedBytes,
            MAX_EVENTS,
            EVENT_BYTE_LIMIT
        );
        if (projectedLimit.would_exceed) {
            state.telemetry_truncated = true;
            state.event_log_limit_reached = true;
            return false;
        }
        state.event_counter += 1;
        state.event_log_byte_count = projectedBytes;
        state.events.push(event);
        if (projectedLimit.capacity_reached) {
            state.event_log_limit_reached = true;
        }
        if (persist) scheduleSnapshot();
        return true;
    }

    function logBrowserEvent(type, details, persist) {
        if (!Object.hasOwn(state.browser_event_detail_counts, type)) {
            return logEvent(type, details, persist);
        }
        const count = state.browser_event_detail_counts[type];
        if (count >= MAX_BROWSER_EVENT_DETAILS_PER_TYPE) {
            if (!state.browser_event_details_truncated_by_type[type]) {
                state.browser_event_details_truncated_by_type[type] = true;
                if (persist) scheduleSnapshot();
            }
            return false;
        }
        const stored = logEvent(type, details, persist);
        if (stored) state.browser_event_detail_counts[type] += 1;
        return stored;
    }

    function incrementProcessCount(container, key, round = null) {
        const current = boundedCount(
            container[key],
            MAX_PROCESS_EVENT_COUNT_PER_ROUND
        );
        if (current >= MAX_PROCESS_EVENT_COUNT_PER_ROUND) {
            if (round) round.browser_process_count_limit_reached = true;
            return false;
        }
        container[key] = current + 1;
        return true;
    }

    function recordBlockedInputAttempt(category, details = {}) {
        if (state.mode !== 'responding' || !state.current_round) return;
        const round = state.current_round;
        if (!Object.hasOwn(round.blocked_input_attempts, category)) return;
        if (!incrementProcessCount(round.blocked_input_attempts, category, round)) {
            return;
        }
        state.blocked_input_attempt_counts[category] = Math.min(
            state.blocked_input_attempt_counts[category] + 1,
            1_000_000
        );
        round.blocked_input_attempt_event_count = Math.min(
            round.blocked_input_attempt_event_count + 1,
            MAX_PROCESS_EVENT_COUNT_PER_ROUND
        );
        if (round.blocked_input_attempt_event_count <= 20) {
            logEvent('response_input_attempt_blocked', {
                attempt_category: category,
                ...details
            }, false);
        } else {
            round.blocked_input_attempt_event_log_truncated = true;
        }
    }

    function recordPointerActivation(event) {
        if (state.mode !== 'responding' || !state.current_round) return;
        const reportedType = typeof event.pointerType === 'string'
            ? event.pointerType.toLowerCase()
            : '';
        const pointerType = ['mouse', 'touch', 'pen'].includes(reportedType)
            ? reportedType
            : 'unknown';
        if (!incrementProcessCount(
            state.current_round.response_pointer_types,
            pointerType,
            state.current_round
        )) return;
        state.response_pointer_type_counts[pointerType] = Math.min(
            state.response_pointer_type_counts[pointerType] + 1,
            1_000_000
        );
    }

    function recordCopyAttempt() {
        if (!['presenting', 'responding'].includes(state.mode) || !state.current_round) {
            return;
        }
        if (!incrementProcessCount(
            state.current_round,
            'copy_attempt_count',
            state.current_round
        )) return;
        state.copy_attempt_count = Math.min(state.copy_attempt_count + 1, 1_000_000);
        if (state.current_round.copy_attempt_count <= 5) {
            logEvent('copy_attempt', {task_state: state.mode}, false);
        } else {
            state.current_round.copy_attempt_event_log_truncated = true;
        }
    }

    function classifyBlockedKeyboardAttempt(event) {
        const key = typeof event.key === 'string' ? event.key : '';
        const code = typeof event.code === 'string' ? event.code : '';
        if (/^[0-9]$/.test(key) || /^Numpad[0-9]$/.test(code)) {
            return 'keyboard_digit';
        }
        if (key === 'Backspace' || key === 'Delete') {
            return 'keyboard_correction';
        }
        if (key === 'Enter' || code === 'NumpadEnter') {
            return 'keyboard_submit';
        }
        if (
            key.length === 1
            && !event.ctrlKey
            && !event.metaKey
            && !event.altKey
        ) return 'keyboard_other_printable';
        return null;
    }

    function recordTechnicalFailure(type) {
        const field = type === 'unhandled_rejection'
            ? 'unhandled_rejection_count'
            : 'technical_error_count';
        state[field] = Math.min(state[field] + 1, 1_000_000);
        if (state[field] <= MAX_TECHNICAL_ERROR_EVENTS_PER_TYPE) {
            logEvent('technical_runtime_failure', {
                failure_type: type,
                task_state: state.mode
            }, true);
        } else {
            state.technical_error_events_truncated = true;
        }
    }

    function setStatus(message) {
        dom.taskStatus.textContent = message;
    }

    function setAlert(message) {
        dom.taskAlert.textContent = message;
        dom.taskAlert.hidden = !message;
    }

    function delay(milliseconds) {
        return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
    }

    function setUiState(uiState) {
        dom.app.dataset.uiState = uiState;
        dom.app.setAttribute('aria-busy', String(uiState === 'presenting'));
    }

    function cssTimeToMilliseconds(value) {
        const textValue = String(value || '').trim();
        if (textValue.endsWith('ms')) {
            const milliseconds = Number.parseFloat(textValue.slice(0, -2));
            return Number.isFinite(milliseconds) ? Math.max(0, milliseconds) : 0;
        }
        if (textValue.endsWith('s')) {
            const seconds = Number.parseFloat(textValue.slice(0, -1));
            return Number.isFinite(seconds) ? Math.max(0, seconds * 1000) : 0;
        }
        return 0;
    }

    function uiTransitionDuration(variableName) {
        if (typeof window.getComputedStyle !== 'function') return 0;
        return cssTimeToMilliseconds(
            window.getComputedStyle(dom.app).getPropertyValue(variableName)
        );
    }

    function waitForUiTransition(durationMs) {
        if (!(durationMs > 0)) return nextPaint();
        return new Promise((resolve) => {
            let completed = false;
            let timeoutId = null;
            const finish = () => {
                if (completed) return;
                completed = true;
                if (timeoutId !== null) window.clearTimeout(timeoutId);
                dom.app.removeEventListener?.('transitionend', onTransitionEnd);
                resolve();
            };
            const onTransitionEnd = (event) => {
                if (event.target !== dom.app || event.propertyName !== 'opacity') return;
                finish();
            };
            dom.app.addEventListener('transitionend', onTransitionEnd);
            timeoutId = window.setTimeout(
                finish,
                durationMs + UI_TRANSITION_TIMEOUT_BUFFER_MS
            );
        });
    }

    async function transitionUiState(uiState, options = {}) {
        const target = options.target || null;
        const stillCurrent = typeof options.stillCurrent === 'function'
            ? options.stillCurrent
            : () => true;
        const exitDuration = uiTransitionDuration('--dsb-state-exit-duration');
        const enterDuration = uiTransitionDuration('--dsb-state-enter-duration');
        const motionEnabled = exitDuration > 0 || enterDuration > 0;
        const reducedMotion = window.matchMedia?.(
            '(prefers-reduced-motion: reduce)'
        ).matches === true;

        if (motionEnabled && dom.app.dataset.uiState !== uiState) {
            dom.app.dataset.uiTransition = 'leaving';
            await nextPaint();
            if (reducedMotion) await delay(exitDuration);
            else await waitForUiTransition(exitDuration);
            if (!stillCurrent()) {
                delete dom.app.dataset.uiTransition;
                return false;
            }
        }

        setUiState(uiState);
        if (motionEnabled) {
            dom.app.dataset.uiTransition = 'entering';
            await nextPaint();
        }
        if (target) {
            await settleElementInView(target, {
                requireFullyVisible: options.requireFullyVisible === true,
                block: options.block
            });
        }
        if (!stillCurrent()) {
            delete dom.app.dataset.uiTransition;
            return false;
        }
        if (!motionEnabled) return true;

        if (reducedMotion) {
            await delay(enterDuration);
            delete dom.app.dataset.uiTransition;
            await nextPaint();
            return stillCurrent();
        }
        const transitionFinished = waitForUiTransition(enterDuration);
        delete dom.app.dataset.uiTransition;
        await transitionFinished;
        return stillCurrent();
    }

    function nextPaint() {
        return new Promise((resolve) => {
            const requestFrame = typeof window.requestAnimationFrame === 'function'
                ? window.requestAnimationFrame.bind(window)
                : (callback) => window.setTimeout(callback, 0);
            requestFrame(() => resolve());
        });
    }

    function visibleViewportBounds() {
        const viewport = window.visualViewport;
        const top = Number.isFinite(viewport?.offsetTop) ? viewport.offsetTop : 0;
        const height = Number.isFinite(viewport?.height)
            ? viewport.height
            : window.innerHeight;
        return {
            top: top + VIEWPORT_MARGIN_PX,
            bottom: top + height - VIEWPORT_MARGIN_PX
        };
    }

    function rectIsVisible(rect, requireFullyVisible) {
        const viewport = visibleViewportBounds();
        if (requireFullyVisible && rect.height <= viewport.bottom - viewport.top) {
            return rect.top >= viewport.top && rect.bottom <= viewport.bottom;
        }
        return rect.bottom > viewport.top && rect.top < viewport.bottom;
    }

    function rectIsStable(previous, current) {
        if (!previous || !current) return false;
        return Math.abs(previous.top - current.top) < 0.5
            && Math.abs(previous.height - current.height) < 0.5;
    }

    async function settleElementInView(target, options = {}) {
        const requireFullyVisible = options.requireFullyVisible === true;
        const block = options.block || (requireFullyVisible ? 'center' : 'start');
        await nextPaint();
        let previousRect = null;
        for (let pass = 0; pass < LAYOUT_SETTLE_PASSES; pass += 1) {
            if (typeof target.getBoundingClientRect !== 'function') {
                await nextPaint();
                return;
            }
            let rect = target.getBoundingClientRect();
            if (!rectIsVisible(rect, requireFullyVisible)) {
                target.scrollIntoView?.({behavior: 'auto', block, inline: 'nearest'});
            }
            await nextPaint();
            await nextPaint();
            rect = target.getBoundingClientRect();
            if (
                rectIsVisible(rect, requireFullyVisible)
                && (rectIsStable(previousRect, rect) || pass === LAYOUT_SETTLE_PASSES - 1)
            ) return;
            previousRect = rect;
        }
    }

    function setResponseEnabled(enabled) {
        dom.responsePanel.dataset.responseEnabled = String(enabled);
        dom.digitInput.disabled = !enabled;
        dom.digitKeys.forEach((button) => {
            button.disabled = !enabled;
        });
        const correctionsEnabled = enabled && correctionPolicy === 'editable';
        dom.deleteDigit.hidden = correctionPolicy === 'no_correction';
        dom.clearDigits.hidden = correctionPolicy === 'no_correction';
        dom.deleteDigit.disabled = !correctionsEnabled;
        dom.clearDigits.disabled = !correctionsEnabled;
        dom.responseHelp.textContent = correctionPolicy === 'no_correction'
            ? text.fixedResponseHelp
            : text.editableResponseHelp;
        dom.correctionInstructions.textContent = correctionPolicy === 'no_correction'
            ? text.fixedResponseHelp
            : text.editableResponseHelp;
        if (!config.allow_zero) {
            dom.zeroKey.hidden = true;
            dom.zeroKey.disabled = true;
        }
        updateResponseControls();
    }

    function blockStalePage(reason) {
        state.mode = 'blocked_stale_page';
        setUiState('ready');
        if (state.response_timeout_id !== null) {
            window.clearTimeout(state.response_timeout_id);
            state.response_timeout_id = null;
        }
        if (state.response_countdown_id !== null) {
            window.clearInterval(state.response_countdown_id);
            state.response_countdown_id = null;
        }
        if (speechAudioEnabled) window.speechSynthesis.cancel();
        recordedAudioPlayer?.stop();
        setResponseEnabled(false);
        dom.start.disabled = true;
        dom.instructions.disabled = true;
        dom.confirm.disabled = true;
        dom.reloadTask.hidden = false;
        dom.reloadTask.disabled = false;
        dom.taskHeading.textContent = text.stalePageTitle;
        setStatus('');
        setAlert(
            reason === 'stale_client_page'
                ? text.staleClientPage
                : text.stalePage
        );
    }

    function updateResponseControls() {
        const span = state.current_round?.span || config.initial_span;
        const draft = state.current_round?.response_draft || '';
        dom.digitInput.value = draft;
        const length = draft.length;
        dom.digitInput.maxLength = span;
        dom.responseCounter.textContent = interpolate(text.digitsEntered, {
            count: length
        });
        dom.digitKeys.forEach((button) => {
            button.disabled = state.mode !== 'responding'
                || length >= span
                || (!config.allow_zero && button === dom.zeroKey);
        });
        dom.confirm.disabled = state.mode !== 'responding' || length !== span;
        const correctionUnavailable = state.mode !== 'responding'
            || correctionPolicy === 'no_correction'
            || length === 0;
        dom.deleteDigit.hidden = correctionPolicy === 'no_correction';
        dom.clearDigits.hidden = correctionPolicy === 'no_correction';
        dom.deleteDigit.disabled = correctionUnavailable;
        dom.clearDigits.disabled = correctionUnavailable;
    }

    function roundSnapshot() {
        const minimize = (round) => {
            const copy = {...round};
            delete copy.response_draft;
            delete copy.last_response_action_perf_ms;
            delete copy.last_digit_entry_perf_ms;
            delete copy.final_full_response_perf_ms;
            return copy;
        };
        const completed = state.rounds.map(minimize);
        if (state.current_round) completed.push(minimize(state.current_round));
        return completed;
    }

    function totalTaskTimeMs() {
        if (state.task_started_epoch_ms === null) return 0;
        const end = state.task_ended_epoch_ms || Date.now();
        return Math.max(0, end - state.task_started_epoch_ms);
    }

    function buildQualityFlags() {
        const compromised = state.rounds.filter((round) => {
            const flags = round.attention_flags || {};
            return Object.values(flags).some(Boolean);
        });
        const presentationDrifts = state.rounds.flatMap(
            (round) => (round.stimulus_events || []).map((event) => event.duration_drift_ms)
        ).filter((value) => Number.isFinite(value));
        return {
            schema_version: config.telemetry_schema_version,
            focus_policy: config.focus_policy,
            visibility_hidden_count: state.visibility_hidden_count,
            window_blur_count: state.window_blur_count,
            pagehide_count: state.pagehide_count,
            pageshow_restore_count: state.pageshow_restore_count,
            rounds_flagged_for_attention: compromised.map((round) => round.round_id),
            browser_reported_network_change_count:
                state.browser_reported_network_change_count,
            browser_reported_offline_count: state.browser_reported_offline_count,
            technical_error_count: state.technical_error_count,
            unhandled_rejection_count: state.unhandled_rejection_count,
            technical_error_events_truncated: state.technical_error_events_truncated,
            speech_synthesis_supported: runtimeMetadata.speech_synthesis_supported,
            speech_error_count: state.speech_error_count,
            recorded_audio_error_count: state.recorded_audio_error_count,
            recorded_audio_preload_failed: Boolean(recordedAudioPreloadError),
            timer_overrun_count: state.timer_overrun_count,
            maximum_absolute_stimulus_duration_drift_ms: presentationDrifts.length
                ? Math.max(...presentationDrifts.map(Math.abs))
                : 0,
            telemetry_truncated: state.telemetry_truncated,
            client_event_record_limit: MAX_EVENTS,
            client_event_log_byte_limit: EVENT_BYTE_LIMIT,
            client_event_log_byte_count: state.event_log_byte_count,
            client_event_log_limit_reached: state.event_log_limit_reached,
            browser_event_detail_limit_per_type:
                MAX_BROWSER_EVENT_DETAILS_PER_TYPE,
            browser_event_detail_counts_by_type: {
                ...state.browser_event_detail_counts
            },
            browser_event_details_truncated_by_type: {
                ...state.browser_event_details_truncated_by_type
            },
            client_snapshot_warning_bytes: FIELD_WARNING_BYTES,
            client_snapshot_warning_reached: state.snapshot_warning_reached,
            client_snapshot_hard_limit_bytes: FIELD_BYTE_LIMIT,
            client_snapshot_hard_limit_reached: state.snapshot_hard_limit_reached,
            client_round_record_limit: MAX_ROUNDS,
            client_round_record_limit_reached: state.round_record_limit_reached,
            client_live_snapshot_warning_bytes: LIVE_SNAPSHOT_WARNING_BYTES,
            client_live_snapshot_byte_limit: LIVE_SNAPSHOT_BYTE_LIMIT,
            client_last_snapshot_byte_count: state.last_snapshot_byte_count,
            task_stopped_for_telemetry_guard: state.task_stopped_for_telemetry_guard,
            task_stopped_for_presentation_failure:
                state.task_stopped_for_presentation_failure,
            terminal_snapshot_id: state.terminal_snapshot_id,
            terminal_snapshot_acked: state.terminal_snapshot_acked,
            terminal_snapshot_fallback_required:
                state.terminal_snapshot_fallback_required,
            terminal_snapshot_failure_reason: state.terminal_snapshot_failure_reason,
            form_submission_started: state.form_submission_started,
            server_canonicalization_received_round_count:
                state.rounds.length + (state.current_round ? 1 : 0),
            server_canonicalization_round_limit:
                config.server_canonicalization_round_limit,
            server_canonicalization_truncated:
                state.rounds.length + (state.current_round ? 1 : 0)
                    > config.server_canonicalization_round_limit,
            seed_replay_mismatch_count: state.seed_replay_mismatch_count,
            interrupted_round_ids: state.rounds
                .filter((round) => round.status === 'interrupted')
                .map((round) => round.round_id),
            server_snapshot_rehydrated: runtimeMetadata.resumed_from_server_snapshot,
            correction_count: state.correction_count,
            input_method_counts: {...state.input_method_counts},
            blocked_input_attempt_counts: {...state.blocked_input_attempt_counts},
            blocked_input_attempt_event_log_truncated_round_ids: state.rounds
                .filter((round) => round.blocked_input_attempt_event_log_truncated)
                .map((round) => round.round_id),
            response_pointer_type_counts: {...state.response_pointer_type_counts},
            copy_attempt_count: state.copy_attempt_count,
            copy_attempt_event_log_truncated_round_ids: state.rounds
                .filter((round) => round.copy_attempt_event_log_truncated)
                .map((round) => round.round_id),
            browser_process_count_limit_per_round:
                MAX_PROCESS_EVENT_COUNT_PER_ROUND,
            browser_process_count_limit_reached_round_ids: state.rounds
                .filter((round) => round.browser_process_count_limit_reached)
                .map((round) => round.round_id),
            data_quality_exclusions_applied: false,
            browser_process_telemetry_trusted: false,
            validation_claimed: false,
            runtime_metadata_level: config.runtime_metadata_level
        };
    }

    function syncHiddenFields() {
        const metrics = core.calculateSummaryMetrics(state.rounds, totalTaskTimeMs());
        Object.entries(metrics).forEach(([key, value]) => {
            if (hidden[key]) hidden[key].value = String(value);
        });
        const outcome = core.deriveProtocolOutcome(state.rounds, config);
        const quality = buildQualityFlags();
        const serializableRounds = roundSnapshot();
        hidden.round_data_json.value = JSON.stringify(serializableRounds);
        hidden.event_data_json.value = JSON.stringify(state.events);
        hidden.runtime_metadata_json.value = JSON.stringify(runtimeMetadata);
        hidden.quality_flags_json.value = JSON.stringify(quality);
        hidden.protocol_outcome_json.value = JSON.stringify(outcome);
        hidden.focus_loss_count.value = String(
            state.visibility_hidden_count + state.window_blur_count
        );
        hidden.protocol_span_estimate.value = String(outcome.protocol_span_estimate ?? 0);
        hidden.submission_snapshot_id.value = String(state.snapshot_counter);
        hidden.submission_client_token.value = config.client_run_token || '';
        return {metrics, outcome, quality, serializableRounds};
    }

    function currentDurabilityStatus() {
        return core.terminalDurabilityStatus({
            task_completed: state.task_completed,
            terminal_snapshot_acked: state.terminal_snapshot_acked,
            terminal_snapshot_fallback_required:
                state.terminal_snapshot_fallback_required,
            form_submission_started: state.form_submission_started,
            has_task_data: Boolean(state.rounds.length || state.current_round)
        });
    }

    function updateTerminalDurabilityUi() {
        if (!state.task_completed) return;
        const durability = currentDurabilityStatus();
        dom.next.hidden = false;
        dom.next.disabled = !durability.continue_enabled;
        if (durability.awaiting_ack) {
            setStatus(text.savingFinal);
        } else if (durability.form_fallback_required) {
            setStatus(text.formFallback);
        } else if (state.task_stopped_for_telemetry_guard) {
            setStatus(text.telemetryLimit);
        } else if (state.task_stopped_for_presentation_failure) {
            setStatus(text.presentationFailed);
        } else if (durability.durable) {
            setStatus(text.savedFinal);
        }
    }

    function beginTerminalDurability() {
        state.terminal_snapshot_id = null;
        state.terminal_snapshot_acked = false;
        state.terminal_snapshot_fallback_required = false;
        state.terminal_snapshot_failure_reason = null;
        state.form_submission_started = false;
        updateTerminalDurabilityUi();
    }

    function cancelTerminalAckWatchdog() {
        if (state.terminal_ack_timeout_id === null) return;
        window.clearTimeout(state.terminal_ack_timeout_id);
        state.terminal_ack_timeout_id = null;
    }

    function startTerminalAckWatchdog(snapshotId) {
        cancelTerminalAckWatchdog();
        state.terminal_ack_timeout_id = window.setTimeout(() => {
            state.terminal_ack_timeout_id = null;
            if (
                state.terminal_snapshot_acked
                || state.form_submission_started
                || state.terminal_snapshot_id !== snapshotId
            ) return;
            logEvent('terminal_checkpoint_ack_timeout', {
                snapshot_id: snapshotId,
                timeout_ms: TERMINAL_ACK_TIMEOUT_MS
            }, false);
            requireTerminalFormFallback('terminal_checkpoint_ack_timeout');
        }, TERMINAL_ACK_TIMEOUT_MS);
    }

    function requireTerminalFormFallback(reason) {
        if (!state.task_completed || state.terminal_snapshot_acked) return;
        cancelTerminalAckWatchdog();
        state.terminal_snapshot_fallback_required = true;
        state.terminal_snapshot_failure_reason = reason;
        updateTerminalDurabilityUi();
        syncHiddenFields();
    }

    function confirmTerminalSnapshot(snapshotId) {
        if (
            !state.task_completed
            || state.terminal_snapshot_id === null
            || snapshotId < state.terminal_snapshot_id
        ) return;
        cancelTerminalAckWatchdog();
        state.terminal_snapshot_acked = true;
        state.terminal_snapshot_fallback_required = false;
        state.terminal_snapshot_failure_reason = null;
        logEvent('terminal_checkpoint_confirmed', {
            snapshot_id: snapshotId,
            required_snapshot_id: state.terminal_snapshot_id
        }, false);
        updateTerminalDurabilityUi();
        syncHiddenFields();
    }

    function persistSnapshot() {
        if (state.mode === 'blocked_stale_page' || state.safe_reload_requested) return;
        state.snapshot_scheduled = false;
        if (state.snapshot_timeout_id !== null) {
            window.clearTimeout(state.snapshot_timeout_id);
            state.snapshot_timeout_id = null;
        }
        if (!host.canCheckpoint()) {
            syncHiddenFields();
            requireTerminalFormFallback('live_channel_unavailable');
            return;
        }
        state.snapshot_counter += 1;
        if (
            state.task_completed
            && !state.terminal_snapshot_acked
            && state.terminal_snapshot_id === null
        ) {
            state.terminal_snapshot_id = state.snapshot_counter;
            updateTerminalDurabilityUi();
        }
        const hadPriorSentId = Object.hasOwn(runtimeMetadata, 'last_snapshot_sent_id');
        const priorSentId = runtimeMetadata.last_snapshot_sent_id;
        runtimeMetadata.last_snapshot_attempted_id = state.snapshot_counter;
        runtimeMetadata.last_snapshot_sent_id = state.snapshot_counter;
        const snapshot = syncHiddenFields();
        const payload = {
            round_data_json: snapshot.serializableRounds,
            event_data_json: state.events,
            runtime_metadata_json: runtimeMetadata,
            quality_flags_json: snapshot.quality,
            protocol_outcome_json: snapshot.outcome
        };
        const fieldBytes = Object.fromEntries(
            Object.entries(payload).map(([name, value]) => [
                name,
                core.utf8ByteLength(JSON.stringify(value))
            ])
        );
        const warningFields = Object.entries(fieldBytes)
            .filter(([, bytes]) => bytes >= FIELD_WARNING_BYTES)
            .map(([name]) => name);
        const oversizedFields = Object.entries(fieldBytes)
            .filter(([name, bytes]) => bytes > (
                name === 'event_data_json' ? EVENT_BYTE_LIMIT : FIELD_BYTE_LIMIT
            ))
            .map(([name]) => name);
        const envelope = {
            type: 'dsb_snapshot',
            snapshot_id: state.snapshot_counter,
            client_run_token: config.client_run_token || null,
            payload
        };
        const snapshotBytes = core.utf8ByteLength(JSON.stringify(envelope));
        state.last_snapshot_byte_count = snapshotBytes;
        const snapshotWarning = snapshotBytes >= LIVE_SNAPSHOT_WARNING_BYTES;
        const snapshotOversized = snapshotBytes > LIVE_SNAPSHOT_BYTE_LIMIT;
        if (warningFields.length || snapshotWarning) {
            state.snapshot_warning_reached = true;
            if (!state.task_completed) setAlert(text.telemetryWarning);
            if (['ready_practice', 'ready_task'].includes(state.mode)) {
                dom.start.textContent = text.finishSafely;
            }
        }
        if (oversizedFields.length || snapshotOversized) {
            state.snapshot_hard_limit_reached = true;
            if (hadPriorSentId) runtimeMetadata.last_snapshot_sent_id = priorSentId;
            else delete runtimeMetadata.last_snapshot_sent_id;
            runtimeMetadata.last_checkpoint_rejection = {
                source: 'client_preflight',
                snapshot_id: state.snapshot_counter,
                reason: oversizedFields.length
                    ? 'field_byte_limit_exceeded'
                    : 'snapshot_byte_limit_exceeded',
                oversized_fields: oversizedFields,
                field_bytes: fieldBytes,
                snapshot_bytes: snapshotBytes,
                snapshot_byte_limit: LIVE_SNAPSHOT_BYTE_LIMIT
            };
            if (!state.task_completed) setAlert(text.telemetryLimit);
            syncHiddenFields();
            requireTerminalFormFallback(
                oversizedFields.length
                    ? 'client_field_byte_limit_exceeded'
                    : 'client_snapshot_byte_limit_exceeded'
            );
            return;
        }
        try {
            host.sendCheckpoint(envelope);
            if (
                state.terminal_snapshot_id !== null
                && state.snapshot_counter === state.terminal_snapshot_id
                && !state.terminal_snapshot_acked
            ) startTerminalAckWatchdog(state.terminal_snapshot_id);
            logEvent('checkpoint_sent', {
                snapshot_id: state.snapshot_counter,
                snapshot_bytes: snapshotBytes
            }, false);
            syncHiddenFields();
        } catch (error) {
            if (hadPriorSentId) runtimeMetadata.last_snapshot_sent_id = priorSentId;
            else delete runtimeMetadata.last_snapshot_sent_id;
            runtimeMetadata.live_snapshot_failures += 1;
            logEvent('checkpoint_send_error', {
                snapshot_id: state.snapshot_counter,
                error_name: error?.name || 'unknown'
            }, false);
            requireTerminalFormFallback('checkpoint_send_error');
        }
    }

    function scheduleSnapshot() {
        if (state.mode === 'blocked_stale_page' || state.safe_reload_requested) return;
        if (state.snapshot_scheduled) return;
        state.snapshot_scheduled = true;
        state.snapshot_timeout_id = window.setTimeout(persistSnapshot, 80);
    }

    function updateProgress() {
        const completed = state.protocol.completed_task_rounds;
        const maximum = config.num_task_rounds;
        const isFixedLength = config.protocol_id === 'fixed';
        dom.progress.hidden = !isFixedLength;
        if (!isFixedLength) {
            dom.progress.removeAttribute('aria-valuemin');
            dom.progress.removeAttribute('aria-valuemax');
            dom.progress.removeAttribute('aria-valuenow');
            const label = state.task_completed
                ? text.completed
                : interpolate(text.progress, {current: completed + 1});
            dom.progress.setAttribute('aria-valuetext', label);
            dom.progressText.textContent = label;
            dom.progressFill.style.transform = 'scaleX(0)';
            return;
        }
        dom.progress.setAttribute('aria-valuemin', '0');
        dom.progress.setAttribute('aria-valuemax', String(maximum));
        dom.progress.removeAttribute('aria-valuetext');
        const progressValue = state.task_completed
            && !state.task_stopped_for_telemetry_guard
            ? maximum
            : Math.min(completed, maximum);
        dom.progress.setAttribute('aria-valuenow', String(progressValue));
        dom.progressFill.style.transform = `scaleX(${maximum ? progressValue / maximum : 0})`;
        dom.progressText.textContent = state.task_completed
            ? text.completed
            : interpolate(text.progress, {
                current: Math.min(completed + 1, maximum),
                total: maximum
            });
    }

    function updateReadyUi() {
        setUiState('ready');
        dom.instructions.disabled = false;
        dom.digitInput.value = '';
        setResponseEnabled(false);
        dom.confirm.textContent = text.confirm;
        dom.taskHeading.textContent = text.ready;
        dom.arrPrint.textContent = '—';
        dom.arrPrint.hidden = false;
        dom.audioCue.hidden = true;
        dom.stimulusFrame.classList.remove('is-active');
        dom.start.disabled = (
            speechAudioEnabled && !runtimeMetadata.speech_synthesis_supported
        ) || (
            recordedAudioEnabled
            && (!recordedAudioReady || Boolean(recordedAudioPreloadError))
        );

        if (state.mode === 'ready_practice') {
            dom.phaseLabel.textContent = text.practice;
            dom.start.textContent = state.practice_completed ? text.nextPractice : text.startPractice;
            dom.progressText.textContent = interpolate(text.practiceProgress, {
                current: Math.min(
                    state.practice_completed + 1,
                    config.num_practice_rounds
                )
            });
        } else {
            dom.phaseLabel.textContent = text.task;
            dom.start.textContent = state.protocol.completed_task_rounds
                ? text.nextTaskRound
                : text.startTask;
            updateProgress();
        }
        setStatus(
            recordedAudioEnabled && !recordedAudioReady && !recordedAudioPreloadError
                ? text.audioLoading
                : text.ready
        );
        updateResponseControls();
    }

    function resolveVoice() {
        if (
            !speechAudioEnabled
            || !runtimeMetadata.speech_synthesis_supported
        ) return null;
        const voices = window.speechSynthesis.getVoices();
        let selected = null;
        if (config.tts_voice_name) {
            selected = voices.find((voice) => voice.name === config.tts_voice_name) || null;
        }
        if (!selected && config.tts_language) {
            const baseLanguage = config.tts_language.split('-')[0].toLowerCase();
            selected = voices.find(
                (voice) => voice.lang?.toLowerCase() === config.tts_language.toLowerCase()
            ) || voices.find(
                (voice) => voice.lang?.toLowerCase().startsWith(baseLanguage)
            ) || null;
        }
        if (!selected) selected = voices.find((voice) => voice.default) || voices[0] || null;
        runtimeMetadata.selected_speech_voice = selected
            ? {
                name: selected.name,
                lang: selected.lang,
                default: Boolean(selected.default),
                local_service: Boolean(selected.localService)
            }
            : {name: 'browser_default_unresolved', lang: config.tts_language || null};
        return selected;
    }

    function speakDigit(digit, stimulusIndex) {
        if (config.presentation_mode === 'visual') {
            return Promise.resolve({ok: true, status: 'not_applicable'});
        }
        if (config.presentation_mode === 'dual' && config.tts_volume <= 0) {
            return Promise.resolve({ok: true, status: 'visual_fallback_audio_suppressed'});
        }
        if (config.presentation_mode === 'dual') window.speechSynthesis.cancel();
        const voice = resolveVoice();
        const utterance = new SpeechSynthesisUtterance(String(digit));
        utterance.lang = config.tts_language;
        utterance.rate = config.tts_rate;
        utterance.pitch = config.tts_pitch;
        utterance.volume = config.tts_volume;
        if (voice) utterance.voice = voice;
        const activeRound = state.current_round;
        const speechRecord = {
            stimulus_index: stimulusIndex,
            digit,
            requested_at_epoch_ms: Date.now(),
            requested_at_round_ms: performance.now() - activeRound.round_started_perf_ms,
            voice_name: voice?.name || 'browser_default_unresolved',
            voice_language: voice?.lang || config.tts_language,
            started_at_round_ms: null,
            ended_at_round_ms: null,
            error: null,
            completion_status: 'requested'
        };
        activeRound.speech_events.push(speechRecord);
        let speechCallbackSettled = false;
        const onStart = () => {
            if (speechCallbackSettled) return;
            speechRecord.started_at_round_ms = performance.now() - activeRound.round_started_perf_ms;
            speechRecord.completion_status = 'started';
            logEvent('speech_started', {
                source_round_id: activeRound.round_id,
                stimulus_index: stimulusIndex,
                digit
            }, false);
        };
        const onEnd = () => {
            if (speechCallbackSettled) return;
            speechCallbackSettled = true;
            speechRecord.ended_at_round_ms = performance.now() - activeRound.round_started_perf_ms;
            speechRecord.completion_status = 'ended';
            logEvent('speech_ended', {
                source_round_id: activeRound.round_id,
                stimulus_index: stimulusIndex,
                digit
            }, false);
        };
        const onError = (event) => {
            if (speechCallbackSettled) return;
            speechCallbackSettled = true;
            speechRecord.error = event.error || 'unknown';
            speechRecord.completion_status = speechRecord.error === 'speech_timeout'
                ? 'timeout'
                : ['canceled', 'interrupted', 'aborted'].includes(speechRecord.error)
                    ? 'aborted'
                    : 'error';
            state.speech_error_count += 1;
            activeRound.presentation_audio_error = true;
            activeRound.effective_presentation_mode = core.effectivePresentationMode(
                config.presentation_mode,
                true
            );
            logEvent('speech_error', {
                source_round_id: activeRound.round_id,
                stimulus_index: stimulusIndex,
                digit,
                error: speechRecord.error
            }, false);
        };
        const requestDetails = {
            stimulus_index: stimulusIndex,
            digit,
            voice_name: speechRecord.voice_name
        };
        logEvent('speech_requested', requestDetails, false);

        if (config.presentation_mode === 'speech_synthesis') {
            return core.speakAndAwait(window.speechSynthesis, utterance, {
                timeout_ms: config.speech_utterance_timeout_ms,
                on_start: onStart,
                on_end: onEnd,
                on_error: onError,
                set_timeout: window.setTimeout.bind(window),
                clear_timeout: window.clearTimeout.bind(window)
            });
        }
        utterance.onstart = onStart;
        utterance.onend = onEnd;
        utterance.onerror = onError;
        const markIncompleteAtVisualOffset = () => {
            if (
                speechCallbackSettled
                || !['requested', 'started'].includes(speechRecord.completion_status)
            ) {
                return false;
            }
            speechCallbackSettled = true;
            speechRecord.error = speechRecord.completion_status === 'requested'
                ? 'speech_callbacks_unconfirmed'
                : 'speech_not_completed_within_visual_window';
            speechRecord.completion_status = 'unconfirmed';
            state.speech_error_count += 1;
            activeRound.presentation_audio_error = true;
            activeRound.effective_presentation_mode = core.effectivePresentationMode(
                config.presentation_mode,
                true
            );
            logEvent('speech_error', {
                source_round_id: activeRound.round_id,
                stimulus_index: stimulusIndex,
                digit,
                error: speechRecord.error
            }, false);
            return true;
        };
        try {
            window.speechSynthesis.speak(utterance);
            return {
                ok: true,
                status: 'scheduled',
                markIncompleteAtVisualOffset
            };
        } catch (error) {
            onError({error: error?.name || 'speech_exception'});
            return {
                ok: true,
                status: 'visual_fallback_with_audio_error',
                markIncompleteAtVisualOffset
            };
        }
    }

    async function playRecordedDigit(digit, stimulusIndex) {
        const activeRound = state.current_round;
        const audioRecord = {
            stimulus_index: stimulusIndex,
            digit,
            audio_set_id: config.audio_set_id,
            audio_set_version: config.audio_set_version,
            audio_set_checksum: config.audio_set_checksum,
            requested_at_epoch_ms: Date.now(),
            requested_at_round_ms: performance.now() - activeRound.round_started_perf_ms,
            started_at_round_ms: null,
            ended_at_round_ms: null,
            error: null,
            completion_status: 'requested'
        };
        activeRound.recorded_audio_events.push(audioRecord);
        logEvent('recorded_audio_requested', {
            source_round_id: activeRound.round_id,
            stimulus_index: stimulusIndex,
            digit,
            audio_set_id: config.audio_set_id,
            audio_set_version: config.audio_set_version
        }, false);
        let failed = false;
        const markFailure = (error) => {
            if (failed || audioRecord.completion_status === 'ended') return;
            failed = true;
            audioRecord.error = recordedAudioErrorCode(
                error,
                'recorded_audio_error'
            );
            audioRecord.completion_status = audioRecord.error
                === 'audio_playback_aborted'
                ? 'aborted'
                : 'error';
            state.recorded_audio_error_count += 1;
            activeRound.presentation_audio_error = true;
            activeRound.effective_presentation_mode = core.effectivePresentationMode(
                config.presentation_mode,
                true
            );
            logEvent('recorded_audio_error', {
                source_round_id: activeRound.round_id,
                stimulus_index: stimulusIndex,
                digit,
                error: audioRecord.error
            }, false);
        };
        try {
            await recordedAudioPlayer.play(digit, {
                on_start() {
                    if (failed) return;
                    audioRecord.started_at_round_ms =
                        performance.now() - activeRound.round_started_perf_ms;
                    audioRecord.completion_status = 'started';
                    logEvent('recorded_audio_started', {
                        source_round_id: activeRound.round_id,
                        stimulus_index: stimulusIndex,
                        digit
                    }, false);
                },
                on_end() {
                    if (failed) return;
                    audioRecord.ended_at_round_ms =
                        performance.now() - activeRound.round_started_perf_ms;
                    audioRecord.completion_status = 'ended';
                    logEvent('recorded_audio_ended', {
                        source_round_id: activeRound.round_id,
                        stimulus_index: stimulusIndex,
                        digit
                    }, false);
                },
                on_error({error}) {
                    markFailure(error);
                }
            });
            return {ok: true, status: 'ended'};
        } catch (error) {
            markFailure(error);
            if (config.presentation_mode === 'dual_recorded_audio') {
                return {ok: true, status: 'visual_fallback_with_audio_error'};
            }
            return {
                ok: false,
                status: audioRecord.completion_status,
                error: audioRecord.error
            };
        }
    }

    function renderStimulus(digit) {
        const visual = config.presentation_mode === 'visual'
            || config.presentation_mode === 'dual'
            || config.presentation_mode === 'dual_recorded_audio';
        const auditory = config.presentation_mode === 'speech_synthesis'
            || config.presentation_mode === 'dual'
            || recordedAudioEnabled;
        dom.arrPrint.hidden = !visual;
        dom.arrPrint.textContent = visual ? String(digit) : '';
        dom.audioCue.hidden = !auditory || visual;
        dom.stimulusFrame.classList.add('is-active');
    }

    function clearStimulus() {
        dom.arrPrint.textContent = '';
        dom.arrPrint.hidden = false;
        dom.audioCue.hidden = true;
        dom.stimulusFrame.classList.remove('is-active');
    }

    async function presentDigits(round) {
        if (config.start_delay_ms > 0) await delay(config.start_delay_ms);
        for (let index = 0; index < round.stimulus_digits.length; index += 1) {
            const digit = round.stimulus_digits[index];
            const onsetPerf = performance.now();
            renderStimulus(digit);
            const record = {
                stimulus_index: index,
                digit,
                onset_epoch_ms: Date.now(),
                onset_round_ms: onsetPerf - round.round_started_perf_ms,
                offset_epoch_ms: null,
                offset_round_ms: null,
                actual_duration_ms: null,
                duration_drift_ms: null,
                completion_basis: config.presentation_mode === 'speech_synthesis'
                    ? 'speech_onend_and_configured_minimum_window'
                    : recordedAudioEnabled
                        ? 'recorded_audio_end_and_configured_minimum_window'
                        : 'configured_visual_duration'
            };
            round.stimulus_events.push(record);
            logEvent('stimulus_onset', {
                stimulus_index: index,
                digit,
                presentation_mode: config.presentation_mode
            }, false);
            let audioOutcome = {ok: true, status: 'not_applicable'};
            if (config.presentation_mode === 'speech_synthesis') {
                [audioOutcome] = await Promise.all([
                    speakDigit(digit, index),
                    delay(config.digit_duration_ms)
                ]);
            } else if (recordedAudioEnabled) {
                [audioOutcome] = await Promise.all([
                    playRecordedDigit(digit, index),
                    delay(config.digit_duration_ms)
                ]);
            } else {
                const dualSpeechHandle = config.presentation_mode === 'dual'
                    ? speakDigit(digit, index)
                    : null;
                await delay(config.digit_duration_ms);
                dualSpeechHandle?.markIncompleteAtVisualOffset?.();
            }
            const offsetPerf = performance.now();
            clearStimulus();
            record.offset_epoch_ms = Date.now();
            record.offset_round_ms = offsetPerf - round.round_started_perf_ms;
            record.actual_duration_ms = offsetPerf - onsetPerf;
            record.duration_drift_ms = config.presentation_mode === 'speech_synthesis'
                ? null
                : record.actual_duration_ms - config.digit_duration_ms;
            if (
                Number.isFinite(record.duration_drift_ms)
                && Math.abs(record.duration_drift_ms) > 100
            ) state.timer_overrun_count += 1;
            logEvent('stimulus_offset', {
                stimulus_index: index,
                digit,
                actual_duration_ms: record.actual_duration_ms,
                duration_drift_ms: record.duration_drift_ms
            }, false);
            if (!audioOutcome.ok) {
                return {
                    ok: false,
                    status: audioOutcome.status,
                    error: audioOutcome.error,
                    stimulus_index: index
                };
            }
            if (
                index < round.stimulus_digits.length - 1
                && config.inter_stimulus_interval_ms > 0
            ) await delay(config.inter_stimulus_interval_ms);
        }
        if (config.presentation_mode === 'dual') window.speechSynthesis.cancel();
        recordedAudioPlayer?.stop();
        return {ok: true, status: 'completed'};
    }

    async function openResponseWindow() {
        const round = state.current_round;
        state.mode = 'responding';
        round.status = 'response_open';
        setStatus(text.respond);
        dom.digitInput.value = '';
        setResponseEnabled(false);
        updateResponseControls();
        const transitionCompleted = await transitionUiState('responding', {
            target: dom.responsePanel,
            requireFullyVisible: false,
            block: 'start',
            stillCurrent: () => (
                state.mode === 'responding' && state.current_round === round
            )
        });
        if (!transitionCompleted) return;
        round.response_window_opened_epoch_ms = Date.now();
        round.response_window_opened_iso = new Date().toISOString();
        round.response_window_opened_perf_ms = performance.now();
        setResponseEnabled(true);
        updateResponseControls();
        logEvent('response_window_opened', {
            span: round.span,
            rt_definition: 'stable_visible_response_panel_to_confirmation_or_timeout'
        }, false);
        persistSnapshot();

        if (config.response_timeout_ms > 0) {
            const deadlinePerf = performance.now() + config.response_timeout_ms;
            state.response_timeout_id = window.setTimeout(
                () => submitCurrentRound(true),
                config.response_timeout_ms
            );
            let lastDisplayedSeconds = null;
            const updateCountdown = () => {
                const seconds = Math.max(0, Math.ceil((deadlinePerf - performance.now()) / 1000));
                if (seconds !== lastDisplayedSeconds) {
                    lastDisplayedSeconds = seconds;
                    setStatus(interpolate(text.remaining, {seconds}));
                }
            };
            updateCountdown();
            state.response_countdown_id = window.setInterval(updateCountdown, 250);
        }
    }

    function createRound(phase, span) {
        state.round_counter += 1;
        const scheduledNumber = phase === 'practice'
            ? state.practice_completed + 1
            : state.protocol.completed_task_rounds + 1;
        const stimulus = core.sequenceForRound(
            config,
            phase,
            scheduledNumber,
            span,
            rng
        );
        return {
            schema_version: config.telemetry_schema_version,
            task_version: config.task_version,
            protocol_id: config.protocol_id,
            protocol_version: config.protocol_version,
            round_id: `dsb-${String(state.round_counter).padStart(3, '0')}`,
            status: 'in_progress',
            phase,
            practice_round_number: phase === 'practice' ? state.practice_completed + 1 : null,
            task_round_number: phase === 'task'
                ? state.protocol.completed_task_rounds + 1
                : null,
            span,
            recall_mode: config.recall_mode,
            presentation_mode: config.presentation_mode,
            effective_presentation_mode: core.effectivePresentationMode(
                config.presentation_mode,
                config.presentation_mode === 'dual' && config.tts_volume <= 0
            ),
            audio_suppressed_by_config:
                config.presentation_mode === 'dual' && config.tts_volume <= 0,
            audio_set_id: config.audio_set_id || null,
            audio_set_version: config.audio_set_version || null,
            audio_set_checksum: config.audio_set_checksum || null,
            recorded_audio_volume: recordedAudioEnabled
                ? config.recorded_audio_volume
                : null,
            recorded_audio_timeout_ms: recordedAudioEnabled
                ? config.recorded_audio_timeout_ms
                : null,
            stimulus_digits: stimulus,
            target_digits: core.targetDigits(stimulus, config.recall_mode),
            response_digits: [],
            correct: null,
            timed_out: false,
            sequence_seed: config.sequence_seed,
            sequence_source: config.sequence_source,
            sequence_generator_id: config.sequence_generator_id,
            administration_id: config.administration_id,
            parallel_form_bank_id: config.parallel_form_bank_id || null,
            parallel_form_bank_version: config.parallel_form_bank_version || null,
            parallel_form_bank_checksum: config.parallel_form_bank_checksum || null,
            parallel_form_id: config.parallel_form_id || null,
            protocol_fingerprint_algorithm: config.protocol_fingerprint_algorithm,
            protocol_fingerprint_id: config.protocol_fingerprint_id,
            sequence_draw_index: state.round_counter,
            digit_duration_ms: config.digit_duration_ms,
            inter_stimulus_interval_ms: config.inter_stimulus_interval_ms,
            start_delay_ms: config.start_delay_ms,
            response_timeout_ms: config.response_timeout_ms,
            round_started_epoch_ms: Date.now(),
            round_started_iso: new Date().toISOString(),
            round_started_perf_ms: performance.now(),
            stimulus_events: [],
            speech_events: [],
            recorded_audio_events: [],
            presentation_status: 'in_progress',
            presentation_audio_error: false,
            presentation_failure_reason: null,
            response_window_opened_epoch_ms: null,
            response_window_opened_iso: null,
            response_window_opened_perf_ms: null,
            first_input_epoch_ms: null,
            first_input_latency_ms: null,
            response_entry_duration_ms: null,
            submitted_epoch_ms: null,
            submitted_iso: null,
            recall_rt_ms: null,
            correction_policy: correctionPolicy,
            response_action_count: 0,
            response_action_intervals_ms: [],
            digit_entry_intervals_ms: [],
            response_action_interval_median_ms: null,
            longest_response_action_pause_ms: null,
            digit_entry_interval_median_ms: null,
            longest_digit_entry_pause_ms: null,
            response_interval_metrics_truncated: false,
            first_full_response_epoch_ms: null,
            first_full_response_latency_ms: null,
            final_full_response_epoch_ms: null,
            final_full_response_latency_ms: null,
            final_full_response_to_confirmation_ms: null,
            last_response_action_perf_ms: null,
            last_digit_entry_perf_ms: null,
            final_full_response_perf_ms: null,
            response_input_methods: {keyboard: 0, keypad: 0, paste: 0},
            blocked_input_attempts: blankBlockedAttemptCounts(),
            blocked_input_attempt_event_count: 0,
            blocked_input_attempt_event_log_truncated: false,
            response_pointer_types: blankPointerTypeCounts(),
            copy_attempt_count: 0,
            copy_attempt_event_log_truncated: false,
            browser_process_count_limit_reached: false,
            response_draft: '',
            correction_count: 0,
            attention_flags: {
                visibility_hidden_during_presentation: false,
                visibility_hidden_during_response: false,
                window_blur_during_presentation: false,
                window_blur_during_response: false
            }
        };
    }

    function stopAfterPresentationFailure(round, outcome) {
        round.status = 'presentation_failed';
        round.presentation_status = outcome.status === 'aborted' ? 'aborted' : 'failed';
        round.presentation_failure_reason = outcome.error || outcome.status || 'unknown';
        round.presentation_failed_epoch_ms = Date.now();
        round.presentation_failed_iso = new Date().toISOString();
        round.correct = null;
        state.rounds.push(round);
        state.current_round = null;
        state.task_stopped_for_presentation_failure = true;
        state.task_completed = true;
        state.mode = 'completed';
        state.protocol = {
            ...state.protocol,
            stopped: true,
            stop_reason: 'presentation_failure'
        };
        state.task_ended_epoch_ms = Date.now();
        renderCompletedUi();
        beginTerminalDurability();
        dom.taskHeading.textContent = text.finishSafely;
        setAlert(text.presentationFailed);
        logEvent('task_stopped_presentation_failure', {
            source_round_id: round.round_id,
            presentation_status: round.presentation_status,
            presentation_failure_reason: round.presentation_failure_reason,
            stimulus_index: outcome.stimulus_index
        }, false);
        persistSnapshot();
    }

    async function startRound(recordedAudioUnlockPromise = null) {
        if (!['ready_practice', 'ready_task'].includes(state.mode)) return;
        if (
            state.snapshot_warning_reached
            || state.snapshot_hard_limit_reached
            || state.round_record_limit_reached
        ) {
            stopForTelemetryGuard();
            return;
        }
        if (roundSnapshot().length >= MAX_ROUNDS) {
            state.round_record_limit_reached = true;
            logEvent('round_start_blocked_record_limit', {
                round_record_limit: MAX_ROUNDS
            }, false);
            stopForTelemetryGuard();
            return;
        }
        if (document.hidden) {
            setAlert(text.hiddenStart);
            logEvent('round_start_blocked_hidden_document', {}, true);
            return;
        }
        const needsSpeech = speechAudioEnabled;
        if (needsSpeech && !runtimeMetadata.speech_synthesis_supported) {
            setAlert(text.speechUnavailable);
            logEvent('round_start_blocked_speech_unavailable', {}, true);
            return;
        }
        if (recordedAudioEnabled && (!recordedAudioReady || recordedAudioPreloadError)) {
            setAlert(
                recordedAudioPreloadError
                    ? text.recordedAudioUnavailable
                    : text.audioLoading
            );
            logEvent('round_start_blocked_recorded_audio_unavailable', {}, true);
            return;
        }
        if (recordedAudioEnabled) {
            if (!recordedAudioUnlockPromise) {
                setAlert(text.recordedAudioTapRequired);
                return;
            }
            dom.start.disabled = true;
            logEvent('recorded_audio_unlock_started', {
                audio_set_id: config.audio_set_id,
                audio_set_version: config.audio_set_version
            }, false);
            try {
                await recordedAudioUnlockPromise;
                logEvent('recorded_audio_unlock_completed', {
                    audio_set_id: config.audio_set_id,
                    audio_set_version: config.audio_set_version
                }, false);
            } catch (error) {
                const errorCode = recordedAudioErrorCode(
                    error,
                    'recorded_audio_unlock_error'
                );
                state.recorded_audio_error_count += 1;
                logEvent('recorded_audio_unlock_error', {
                    audio_set_id: config.audio_set_id,
                    audio_set_version: config.audio_set_version,
                    error: errorCode
                }, false);
                setAlert(text.recordedAudioUnavailable);
                updateReadyUi();
                scheduleSnapshot();
                return;
            }
        }

        const phase = state.mode === 'ready_practice' ? 'practice' : 'task';
        setAlert('');
        dom.start.disabled = true;
        dom.instructions.disabled = true;
        setResponseEnabled(false);
        const span = phase === 'practice' ? config.initial_span : state.protocol.current_span;
        state.mode = 'presenting';
        dom.phaseLabel.textContent = phase === 'practice' ? text.practice : text.task;
        dom.taskHeading.textContent = phase === 'practice'
            ? interpolate(text.practiceProgress, {
                current: state.practice_completed + 1,
                total: config.num_practice_rounds
            })
            : interpolate(text.progress, {
                current: state.protocol.completed_task_rounds + 1,
                total: config.num_task_rounds
        });
        setStatus(text.getReady);
        const transitionCompleted = await transitionUiState('presenting', {
            target: dom.taskStage,
            requireFullyVisible: true,
            block: 'center',
            stillCurrent: () => state.mode === 'presenting'
        });
        if (!transitionCompleted) return;
        if (document.hidden) {
            state.mode = phase === 'practice' ? 'ready_practice' : 'ready_task';
            updateReadyUi();
            setAlert(text.hiddenStart);
            logEvent('round_start_blocked_hidden_document', {}, true);
            return;
        }
        state.current_round = createRound(phase, span);
        if (phase === 'task' && state.task_started_epoch_ms === null) {
            state.task_started_epoch_ms = state.current_round.round_started_epoch_ms;
            state.task_started_perf_ms = state.current_round.round_started_perf_ms;
        }
        logEvent('round_started', {
            span,
            recall_mode: config.recall_mode,
            presentation_mode: config.presentation_mode
        }, false);
        persistSnapshot();
        setStatus(
            ['speech_synthesis', 'recorded_audio'].includes(config.presentation_mode)
                ? text.listen
                : text.remember
        );
        const presentationOutcome = await presentDigits(state.current_round);
        if (state.mode === 'blocked_stale_page') return;
        if (!presentationOutcome.ok) {
            stopAfterPresentationFailure(state.current_round, presentationOutcome);
            return;
        }
        state.current_round.presentation_status = 'completed';
        await openResponseWindow();
    }

    function markFirstInput() {
        const round = state.current_round;
        if (!round || round.first_input_epoch_ms !== null) return;
        round.first_input_epoch_ms = Date.now();
        round.first_input_latency_ms = performance.now() - round.response_window_opened_perf_ms;
        logEvent('first_response_input', {
            latency_ms: round.first_input_latency_ms
        }, false);
    }

    function roundedMs(value) {
        return Number.isFinite(value)
            ? Math.round(value * 1000) / 1000
            : null;
    }

    function medianMs(values) {
        if (!values.length) return null;
        const ordered = values.slice().sort((left, right) => left - right);
        const midpoint = Math.floor(ordered.length / 2);
        return ordered.length % 2
            ? roundedMs(ordered[midpoint])
            : roundedMs((ordered[midpoint - 1] + ordered[midpoint]) / 2);
    }

    /* A response action is an accepted on-screen edit that changes the displayed
       answer. Its intervals include digit entry and allowed corrections. Digit-entry
       intervals include digit taps only; confirmation is timed separately. */
    function recordAcceptedResponseAction(round, previous, current) {
        const actionPerf = performance.now();
        const actionEpoch = Date.now();
        const actionInterval = round.last_response_action_perf_ms === null
            ? null
            : roundedMs(actionPerf - round.last_response_action_perf_ms);
        round.response_action_count = Math.min(
            round.response_action_count + 1,
            MAX_PROCESS_EVENT_COUNT_PER_ROUND
        );
        if (actionInterval !== null) {
            if (round.response_action_intervals_ms.length < MAX_RECORDED_RESPONSE_INTERVALS) {
                round.response_action_intervals_ms.push(actionInterval);
            } else {
                round.response_interval_metrics_truncated = true;
            }
        }
        round.last_response_action_perf_ms = actionPerf;

        const digitWasAdded = current.length > previous.length;
        if (digitWasAdded) {
            const digitInterval = round.last_digit_entry_perf_ms === null
                ? null
                : roundedMs(actionPerf - round.last_digit_entry_perf_ms);
            if (digitInterval !== null) {
                if (round.digit_entry_intervals_ms.length < MAX_RECORDED_RESPONSE_INTERVALS) {
                    round.digit_entry_intervals_ms.push(digitInterval);
                } else {
                    round.response_interval_metrics_truncated = true;
                }
            }
            round.last_digit_entry_perf_ms = actionPerf;
        }

        if (current.length === round.span && previous.length < round.span) {
            const latency = roundedMs(actionPerf - round.response_window_opened_perf_ms);
            if (round.first_full_response_epoch_ms === null) {
                round.first_full_response_epoch_ms = actionEpoch;
                round.first_full_response_latency_ms = latency;
            }
            round.final_full_response_epoch_ms = actionEpoch;
            round.final_full_response_latency_ms = latency;
            round.final_full_response_perf_ms = actionPerf;
        }
    }

    function finalizeResponseProcessMetrics(round, submittedPerf, timedOut) {
        round.response_action_interval_median_ms = medianMs(
            round.response_action_intervals_ms
        );
        round.longest_response_action_pause_ms = round.response_action_intervals_ms.length
            ? Math.max(...round.response_action_intervals_ms)
            : null;
        round.digit_entry_interval_median_ms = medianMs(
            round.digit_entry_intervals_ms
        );
        round.longest_digit_entry_pause_ms = round.digit_entry_intervals_ms.length
            ? Math.max(...round.digit_entry_intervals_ms)
            : null;
        round.final_full_response_to_confirmation_ms = !timedOut
            && round.final_full_response_perf_ms !== null
            ? roundedMs(submittedPerf - round.final_full_response_perf_ms)
            : null;
        delete round.last_response_action_perf_ms;
        delete round.last_digit_entry_perf_ms;
        delete round.final_full_response_perf_ms;
    }

    function setResponseValue(rawValue, method, action) {
        if (state.mode !== 'responding') return;
        const round = state.current_round;
        const previous = round.response_draft;
        if (method !== 'keypad') {
            recordBlockedInputAttempt(
                method === 'paste'
                    ? 'paste'
                    : method === 'drop'
                        ? 'drop'
                        : 'keyboard_other_printable',
                {route: 'direct_response_api'}
            );
            dom.digitInput.value = previous;
            updateResponseControls();
            return;
        }
        const sanitized = core.sanitizeDigitString(rawValue, round.span);
        if (
            correctionPolicy === 'no_correction'
            && sanitized.length < previous.length
        ) {
            dom.digitInput.value = previous;
            updateResponseControls();
            return;
        }
        if (sanitized === previous) {
            dom.digitInput.value = sanitized;
            updateResponseControls();
            return;
        }
        if (sanitized && !previous) markFirstInput();
        if (sanitized.length < previous.length) {
            if (incrementProcessCount(round, 'correction_count', round)) {
                state.correction_count = Math.min(
                    state.correction_count + 1,
                    1_000_000
                );
            }
        }
        if (method && sanitized !== previous) {
            if (incrementProcessCount(round.response_input_methods, method, round)) {
                state.input_method_counts[method] = Math.min(
                    state.input_method_counts[method] + 1,
                    1_000_000
                );
            }
        }
        round.response_draft = sanitized;
        recordAcceptedResponseAction(round, previous, sanitized);
        dom.digitInput.value = sanitized;
        updateResponseControls();
        logEvent('response_edited', {
            action,
            method,
            previous_length: previous.length,
            response_length: sanitized.length
        }, false);
    }

    function clearResponseTimers() {
        if (state.response_timeout_id !== null) {
            window.clearTimeout(state.response_timeout_id);
            state.response_timeout_id = null;
        }
        if (state.response_countdown_id !== null) {
            window.clearInterval(state.response_countdown_id);
            state.response_countdown_id = null;
        }
    }

    function nextModeAfterPracticeFeedback() {
        return state.practice_completed < config.num_practice_rounds
            ? 'ready_practice'
            : 'ready_task';
    }

    function showPracticeFeedback(round, restored = false) {
        if (
            !round
            || round.phase !== 'practice'
            || round.status !== 'completed'
            || typeof round.correct !== 'boolean'
            || !Array.isArray(round.target_digits)
        ) return;

        state.practice_feedback_round_id = round.round_id;
        state.practice_feedback_next_mode = nextModeAfterPracticeFeedback();
        state.mode = 'practice_feedback';
        setUiState('feedback');
        runtimeMetadata.practice_feedback_pending_round_id = round.round_id;

        dom.start.disabled = true;
        dom.instructions.disabled = true;
        setResponseEnabled(false);
        dom.feedbackTitle.textContent = round.correct
            ? text.correctPracticeTitle
            : text.wrongPracticeTitle;
        dom.feedbackMessage.textContent = round.correct
            ? text.correctPracticeMessage
            : text.wrongPracticeMessage;
        dom.feedbackAnswer.textContent = round.target_digits.join(' · ');
        dom.feedbackAnswer.setAttribute(
            'aria-label',
            round.target_digits.join(', ')
        );
        dom.feedbackIcon.textContent = round.correct ? '✓' : '!';
        dom.feedbackModal.classList.toggle('is-correct', round.correct);
        dom.feedbackModal.classList.toggle('is-incorrect', !round.correct);

        if (!dom.feedbackModal.open) {
            if (typeof dom.feedbackModal.showModal === 'function') {
                dom.feedbackModal.showModal();
            } else {
                dom.feedbackModal.setAttribute('open', '');
            }
        }
        window.requestAnimationFrame(() => dom.feedbackContinue.focus());
        logEvent(
            restored ? 'practice_feedback_restored' : 'practice_feedback_shown',
            {
                source_round_id: round.round_id,
                correct: round.correct
            },
            false
        );
    }

    function closePracticeFeedback(method) {
        if (state.mode !== 'practice_feedback' && !dom.feedbackModal.open) return;
        const sourceRoundId = state.practice_feedback_round_id;
        if (dom.feedbackModal.open && typeof dom.feedbackModal.close === 'function') {
            dom.feedbackModal.close();
        } else {
            dom.feedbackModal.removeAttribute('open');
        }
        state.mode = state.practice_feedback_next_mode || nextModeAfterPracticeFeedback();
        state.practice_feedback_round_id = null;
        state.practice_feedback_next_mode = null;
        delete runtimeMetadata.practice_feedback_pending_round_id;
        logEvent('practice_feedback_acknowledged', {
            source_round_id: sourceRoundId,
            method
        }, false);
        updateReadyUi();
        syncHiddenFields();
        persistSnapshot();
        if (!dom.start.disabled) dom.start.focus();
        else dom.instructions.focus();
    }

    function renderCompletedUi() {
        setUiState('complete');
        dom.start.disabled = true;
        dom.instructions.disabled = false;
        dom.confirm.disabled = true;
        setResponseEnabled(false);
        dom.taskHeading.textContent = text.completed;
        dom.phaseLabel.textContent = text.task;
        setStatus(text.completionMessage);
        dom.arrPrint.textContent = '✓';
        dom.arrPrint.hidden = false;
        dom.audioCue.hidden = true;
        dom.next.hidden = false;
        updateProgress();
    }

    function completeTask() {
        state.task_completed = true;
        state.mode = 'completed';
        state.task_ended_epoch_ms = Date.now();
        renderCompletedUi();
        beginTerminalDurability();
        logEvent('task_completed', {
            stop_reason: state.protocol.stop_reason,
            completed_task_rounds: state.protocol.completed_task_rounds
        }, false);
        persistSnapshot();
    }

    function stopForTelemetryGuard() {
        state.task_stopped_for_telemetry_guard = true;
        state.telemetry_truncated = state.telemetry_truncated
            || state.snapshot_hard_limit_reached;
        state.task_completed = true;
        state.mode = 'completed';
        state.protocol = {
            ...state.protocol,
            stopped: true,
            stop_reason: 'telemetry_storage_guard'
        };
        state.task_ended_epoch_ms = Date.now();
        renderCompletedUi();
        beginTerminalDurability();
        dom.taskHeading.textContent = text.finishSafely;
        logEvent('task_stopped_telemetry_guard', {
            completed_task_rounds: state.protocol.completed_task_rounds,
            hard_limit_reached: state.snapshot_hard_limit_reached,
            round_record_limit_reached: state.round_record_limit_reached
        }, false);
        syncHiddenFields();
        if (!state.snapshot_hard_limit_reached) persistSnapshot();
        else requireTerminalFormFallback('telemetry_hard_limit');
    }

    function submitCurrentRound(timedOut) {
        if (state.mode !== 'responding' || !state.current_round) return;
        const round = state.current_round;
        if (timedOut && !state.response_timeout_announcement_pending) {
            state.response_timeout_announcement_pending = true;
            clearResponseTimers();
            setResponseEnabled(false);
            setStatus(text.timeout);
            window.setTimeout(() => submitCurrentRound(true), TIMEOUT_ANNOUNCEMENT_MS);
            return;
        }
        state.response_timeout_announcement_pending = false;
        const response = core.sanitizeDigitString(round.response_draft, round.span)
            .split('')
            .filter(Boolean)
            .map(Number);
        if (!timedOut && response.length !== round.span) {
            setAlert(text.completeResponse);
            return;
        }
        clearResponseTimers();
        setAlert('');
        const submittedPerf = performance.now();
        round.status = 'completed';
        round.response_digits = response;
        delete round.response_draft;
        round.timed_out = Boolean(timedOut);
        round.correct = !timedOut
            && response.length === round.target_digits.length
            && response.every((digit, index) => digit === round.target_digits[index]);
        round.submitted_epoch_ms = Date.now();
        round.submitted_iso = new Date().toISOString();
        round.recall_rt_ms = submittedPerf - round.response_window_opened_perf_ms;
        round.response_entry_duration_ms = round.first_input_epoch_ms === null
            ? null
            : submittedPerf
                - round.response_window_opened_perf_ms
                - round.first_input_latency_ms;
        finalizeResponseProcessMetrics(round, submittedPerf, Boolean(timedOut));
        logEvent(timedOut ? 'response_timeout' : 'response_submitted', {
            correct: round.correct,
            response_length: response.length,
            recall_rt_ms: round.recall_rt_ms
        }, false);
        state.rounds.push(round);
        state.current_round = null;
        dom.digitInput.value = '';
        setResponseEnabled(false);

        if (round.phase === 'practice') {
            round.progression_decision = {
                applied: false,
                reason: 'practice_round_does_not_change_protocol',
                next_span: config.initial_span,
                stop: false
            };
            state.practice_completed += 1;
            state.mode = state.practice_completed < config.num_practice_rounds
                ? 'ready_practice'
                : 'ready_task';
            updateReadyUi();
            showPracticeFeedback(round);
        } else {
            const priorProtocol = state.protocol;
            const nextProtocol = core.recordProtocolResult(
                priorProtocol,
                round.correct,
                round.span,
                config
            );
            const nextSpan = nextProtocol.current_span;
            const action = nextProtocol.stopped
                ? 'stop'
                : nextSpan > round.span
                    ? 'advance'
                    : nextSpan < round.span
                        ? 'decrease'
                        : 'maintain';
            round.progression_decision = {
                applied: true,
                protocol_id: config.protocol_id,
                action,
                previous_span: round.span,
                next_span: nextSpan,
                stop: nextProtocol.stopped,
                stop_reason: nextProtocol.stop_reason,
                completed_task_rounds: nextProtocol.completed_task_rounds,
                current_span_results: nextProtocol.current_span_results.slice(),
                reversal_count: nextProtocol.reversal_spans.length
            };
            state.protocol = nextProtocol;
            logEvent('protocol_progression', {
                source_round_id: round.round_id,
                ...round.progression_decision
            }, false);
            if (state.protocol.stopped) {
                completeTask();
                return;
            }
            state.mode = 'ready_task';
            updateReadyUi();
        }
        syncHiddenFields();
        persistSnapshot();
    }

    function openInstructions() {
        if (['presenting', 'responding', 'practice_feedback'].includes(state.mode)) {
            logEvent('instructions_open_blocked_active_round', {
                task_state: state.mode
            }, false);
            return;
        }
        logEvent('instructions_opened', {}, false);
        if (typeof dom.modal.showModal === 'function') dom.modal.showModal();
        else dom.modal.setAttribute('open', '');
    }

    function closeInstructions(method) {
        if (dom.modal.open && typeof dom.modal.close === 'function') dom.modal.close();
        else dom.modal.removeAttribute('open');
        logEvent('instructions_closed', {method}, false);
        dom.instructions.focus();
    }

    function acceptPointerResponseClick(event, controlRole) {
        const accepted = event.isTrusted === true
            && typeof event.detail === 'number'
            && event.detail > 0;
        if (!accepted) {
            event.preventDefault();
            recordBlockedInputAttempt(
                event.isTrusted === true
                    ? 'non_pointer_activation'
                    : 'untrusted_activation',
                {control_role: controlRole}
            );
            return false;
        }
        recordPointerActivation(event);
        return accepted;
    }

    dom.start.addEventListener('click', (event) => {
        if (!recordedAudioEnabled) {
            return startRound();
        }
        const pointerStart = event.isTrusted === true
            && typeof event.detail === 'number'
            && event.detail > 0;
        if (!pointerStart) {
            setAlert(text.recordedAudioTapRequired);
            return;
        }
        // unlock() calls play() before this event handler returns. Keeping the
        // call here preserves the browser's user activation on phones/tablets.
        const unlockPromise = recordedAudioPlayer.unlock();
        return startRound(unlockPromise);
    });
    dom.confirm.addEventListener('click', (event) => {
        if (!acceptPointerResponseClick(event, 'submit')) return;
        submitCurrentRound(false);
    });
    dom.digitKeys.forEach((button) => {
        button.addEventListener('click', (event) => {
            if (!acceptPointerResponseClick(event, 'digit')) return;
            const draft = state.current_round?.response_draft || '';
            setResponseValue(
                draft + button.dataset.digit,
                'keypad',
                'append_digit'
            );
        });
    });
    dom.deleteDigit.addEventListener('click', (event) => {
        if (correctionPolicy !== 'editable') return;
        if (!acceptPointerResponseClick(event, 'delete')) return;
        const draft = state.current_round?.response_draft || '';
        setResponseValue(draft.slice(0, -1), 'keypad', 'delete_last');
    });
    dom.clearDigits.addEventListener('click', (event) => {
        if (correctionPolicy !== 'editable') return;
        if (!acceptPointerResponseClick(event, 'clear')) return;
        setResponseValue('', 'keypad', 'clear');
    });
    const restoreResponseDisplay = () => {
        dom.digitInput.value = state.current_round?.response_draft || '';
        updateResponseControls();
    };
    ['beforeinput', 'paste', 'drop'].forEach((eventType) => {
        dom.digitInput.addEventListener(eventType, (event) => {
            event.preventDefault();
            restoreResponseDisplay();
        });
    });
    dom.digitInput.addEventListener('input', restoreResponseDisplay);
    dom.digitInput.addEventListener('keydown', (event) => {
        event.preventDefault();
        restoreResponseDisplay();
    });
    document.addEventListener('keydown', (event) => {
        if (state.mode !== 'responding' || !state.current_round) return;
        const category = classifyBlockedKeyboardAttempt(event);
        if (!category) return;
        event.preventDefault();
        if (event.repeat) return;
        recordBlockedInputAttempt(category, {
            event_trusted: event.isTrusted === true
        });
        restoreResponseDisplay();
    }, true);
    ['paste', 'drop'].forEach((eventType) => {
        document.addEventListener(eventType, (event) => {
            if (state.mode !== 'responding' || !state.current_round) return;
            event.preventDefault();
            recordBlockedInputAttempt(eventType, {
                event_trusted: event.isTrusted === true
            });
            restoreResponseDisplay();
        }, true);
    });
    document.addEventListener('copy', recordCopyAttempt, true);
    dom.instructions.addEventListener('click', openInstructions);
    dom.closeInstructions.addEventListener('click', () => closeInstructions('close_button'));
    dom.acknowledgeInstructions.addEventListener('click', () => closeInstructions('acknowledge_button'));
    dom.feedbackContinue.addEventListener('click', () => {
        closePracticeFeedback('continue_button');
    });
    dom.feedbackModal.addEventListener('cancel', (event) => {
        event.preventDefault();
        closePracticeFeedback('escape_key');
    });
    dom.feedbackModal.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        closePracticeFeedback('escape_key');
    });
    dom.modal.addEventListener('cancel', () => {
        logEvent('instructions_closed', {method: 'escape_key'}, false);
    });
    dom.reloadTask.addEventListener('click', () => {
        state.safe_reload_requested = true;
        window.location.reload();
    });

    function markFormSubmissionStarted() {
        state.form_submission_started = true;
        cancelTerminalAckWatchdog();
        runtimeMetadata.form_submission_started_at = new Date().toISOString();
        syncHiddenFields();
    }

    function receiveSubmissionMessage(data) {
        if (
            data?.type === 'dsb_submission_started'
            || data?.type === 'dsb_submission_complete'
        ) {
            markFormSubmissionStarted();
            return;
        }
        if (data?.type === 'dsb_submission_failed') {
            state.form_submission_started = false;
            syncHiddenFields();
        }
    }

    const pageForm = dom.digitInput.closest('form');
    if (pageForm) {
        pageForm.addEventListener('submit', (event) => {
            if (!state.task_completed) {
                event.preventDefault();
                logEvent('form_submission_blocked', {task_state: state.mode}, false);
                return;
            }
            const durability = currentDurabilityStatus();
            if (!durability.continue_enabled) {
                event.preventDefault();
                updateTerminalDurabilityUi();
                return;
            }
            if (
                typeof host.usesNativeFormSubmission === 'function'
                && !host.usesNativeFormSubmission()
            ) return;
            markFormSubmissionStarted();
        });
    }

    document.addEventListener('visibilitychange', () => {
        const hidden = document.visibilityState === 'hidden';
        if (hidden) {
            state.visibility_hidden_count = Math.min(
                state.visibility_hidden_count + 1,
                1_000_000
            );
        }
        if (state.current_round && hidden) {
            if (state.mode === 'presenting') {
                state.current_round.attention_flags.visibility_hidden_during_presentation = true;
            } else if (state.mode === 'responding') {
                state.current_round.attention_flags.visibility_hidden_during_response = true;
            }
        }
        logBrowserEvent('visibility_change', {
            visibility_state: document.visibilityState,
            task_state: state.mode
        }, !hidden);
        if (hidden && !state.form_submission_started) persistSnapshot();
        if (!hidden && !state.task_completed) setAlert(text.focusWarning);
    });

    window.addEventListener('blur', () => {
        state.window_blur_count = Math.min(state.window_blur_count + 1, 1_000_000);
        if (state.current_round) {
            if (state.mode === 'presenting') {
                state.current_round.attention_flags.window_blur_during_presentation = true;
            } else if (state.mode === 'responding') {
                state.current_round.attention_flags.window_blur_during_response = true;
            }
        }
        logBrowserEvent('window_blur', {task_state: state.mode}, true);
    });

    window.addEventListener('focus', () => {
        logBrowserEvent('window_focus', {task_state: state.mode}, false);
    });

    window.addEventListener('pagehide', (event) => {
        state.pagehide_count = Math.min(state.pagehide_count + 1, 1_000_000);
        logBrowserEvent('page_hide', {
            persisted: event.persisted === true,
            task_state: state.mode
        }, false);
        if (!state.form_submission_started) persistSnapshot();
        else syncHiddenFields();
    });

    window.addEventListener('pageshow', (event) => {
        if (event.persisted !== true) return;
        state.pageshow_restore_count = Math.min(
            state.pageshow_restore_count + 1,
            1_000_000
        );
        logBrowserEvent('page_show', {
            persisted: true,
            task_state: state.mode
        }, true);
    });

    const recordBrowserReportedNetworkState = (online) => {
        state.browser_reported_network_change_count = Math.min(
            state.browser_reported_network_change_count + 1,
            1_000_000
        );
        if (!online) {
            state.browser_reported_offline_count = Math.min(
                state.browser_reported_offline_count + 1,
                1_000_000
            );
        }
        runtimeMetadata.browser_reported_online_last = online;
        logBrowserEvent('browser_reported_network_change', {
            browser_reported_online: online,
            task_state: state.mode
        }, true);
    };
    window.addEventListener('online', () => recordBrowserReportedNetworkState(true));
    window.addEventListener('offline', () => recordBrowserReportedNetworkState(false));

    window.addEventListener('error', () => {
        recordTechnicalFailure('error');
    });
    window.addEventListener('unhandledrejection', () => {
        recordTechnicalFailure('unhandled_rejection');
    });

    if (config.runtime_metadata_level === 'standard') {
        window.addEventListener('resize', () => {
            runtimeMetadata.viewport_width = window.innerWidth;
            runtimeMetadata.viewport_height = window.innerHeight;
            runtimeMetadata.viewport_width_min = Math.min(
                runtimeMetadata.viewport_width_min,
                window.innerWidth
            );
            runtimeMetadata.viewport_width_max = Math.max(
                runtimeMetadata.viewport_width_max,
                window.innerWidth
            );
            runtimeMetadata.viewport_height_min = Math.min(
                runtimeMetadata.viewport_height_min,
                window.innerHeight
            );
            runtimeMetadata.viewport_height_max = Math.max(
                runtimeMetadata.viewport_height_max,
                window.innerHeight
            );
            runtimeMetadata.viewport_resize_event_count = Math.min(
                runtimeMetadata.viewport_resize_event_count + 1,
                1_000_000
            );
            state.resize_events_since_log = Math.min(
                state.resize_events_since_log + 1,
                1_000_000
            );
            if (state.resize_timeout_id !== null) {
                window.clearTimeout(state.resize_timeout_id);
            }
            state.resize_timeout_id = window.setTimeout(() => {
                const coalescedEventCount = state.resize_events_since_log;
                state.resize_timeout_id = null;
                state.resize_events_since_log = 0;
                logBrowserEvent('viewport_resize', {
                    width: window.innerWidth,
                    height: window.innerHeight,
                    coalesced_event_count: coalescedEventCount
                }, false);
            }, RESIZE_DEBOUNCE_MS);
        });
    }

    window.addEventListener('beforeunload', (event) => {
        syncHiddenFields();
        if (state.safe_reload_requested) return;
        if (currentDurabilityStatus().warn_before_unload) {
            event.preventDefault();
            event.returnValue = '';
        }
    });

    function receiveCheckpointMessage(data) {
        if (!data) return;
        if (
            config.client_run_token
            && data.client_run_token !== config.client_run_token
        ) return;
        if (data.type === 'dsb_snapshot_rejected') {
            const rejectedSnapshotId = Number(data.snapshot_id);
            const lastAcceptedSnapshotId = Number(data.last_accepted_snapshot_id);
            const lastSentSnapshotId = Number(runtimeMetadata.last_snapshot_sent_id);
            const highestAcknowledgedSnapshotId = Number(
                runtimeMetadata.last_acknowledged_snapshot_id
            );
            if (
                !Number.isInteger(rejectedSnapshotId)
                || rejectedSnapshotId < 1
                || rejectedSnapshotId > 1_000_000
                || !Number.isInteger(lastSentSnapshotId)
                || rejectedSnapshotId > lastSentSnapshotId
            ) {
                runtimeMetadata.invalid_live_response_count = Math.min(
                    runtimeMetadata.invalid_live_response_count + 1,
                    1_000_000
                );
                syncHiddenFields();
                return;
            }
            if (
                Number.isInteger(highestAcknowledgedSnapshotId)
                && rejectedSnapshotId <= highestAcknowledgedSnapshotId
            ) return;
            runtimeMetadata.live_snapshot_failures += 1;
            runtimeMetadata.last_checkpoint_rejection = {
                source: 'server',
                snapshot_id: rejectedSnapshotId,
                reason: data.reason || 'snapshot_rejected',
                field_status: data.field_status || null,
                last_accepted_snapshot_id: Number.isInteger(lastAcceptedSnapshotId)
                    ? lastAcceptedSnapshotId
                    : null
            };
            logEvent('checkpoint_rejected', {
                snapshot_id: rejectedSnapshotId,
                reason: data.reason || 'snapshot_rejected',
                field_status: data.field_status || null
            }, false);
            if (
                data.reason === 'stale_snapshot_id'
                || data.reason === 'stale_client_page'
            ) {
                blockStalePage(data.reason);
            } else if (
                state.terminal_snapshot_id !== null
                && rejectedSnapshotId >= state.terminal_snapshot_id
            ) {
                requireTerminalFormFallback(data.reason || 'server_snapshot_rejected');
            }
            if (
                state.mode !== 'blocked_stale_page'
                && !state.terminal_snapshot_fallback_required
            ) {
                setAlert(text.checkpointRejected);
            }
            syncHiddenFields();
            return;
        }
        if (data.type !== 'dsb_snapshot_ack' || data.stored !== true) return;
        const snapshotId = Number(data.snapshot_id);
        const lastSentSnapshotId = Number(runtimeMetadata.last_snapshot_sent_id);
        const highestAcknowledgedSnapshotId = Number(
            runtimeMetadata.last_acknowledged_snapshot_id
        );
        if (
            !Number.isInteger(snapshotId)
            || snapshotId < 1
            || snapshotId > 1_000_000
            || !Number.isInteger(lastSentSnapshotId)
            || snapshotId > lastSentSnapshotId
        ) {
            runtimeMetadata.invalid_live_response_count = Math.min(
                runtimeMetadata.invalid_live_response_count + 1,
                1_000_000
            );
            syncHiddenFields();
            return;
        }
        if (
            Number.isInteger(highestAcknowledgedSnapshotId)
            && snapshotId <= highestAcknowledgedSnapshotId
        ) return;
        runtimeMetadata.last_acknowledged_snapshot_id = snapshotId;
        state.snapshot_counter = Math.max(state.snapshot_counter, snapshotId);
        logEvent('checkpoint_acknowledged', {
            snapshot_id: snapshotId,
            stored_at: data.stored_at || 'server'
        }, false);
        confirmTerminalSnapshot(snapshotId);
        syncHiddenFields();
    }
    host.setCheckpointReceiver(receiveCheckpointMessage);
    if (typeof host.setSubmissionReceiver === 'function') {
        host.setSubmissionReceiver(receiveSubmissionMessage);
    }

    if (
        speechAudioEnabled
        && runtimeMetadata.speech_synthesis_supported
    ) {
        resolveVoice();
        window.speechSynthesis.addEventListener?.('voiceschanged', resolveVoice);
    }
    const initializationEvent = runtimeMetadata.resumed_from_server_snapshot
        ? 'checkpoint_rehydrated'
        : 'task_initialized';
    logEvent(initializationEvent, {
        task_version: config.task_version,
        telemetry_schema_version: config.telemetry_schema_version,
        protocol_id: config.protocol_id,
        protocol_version: config.protocol_version,
        recall_mode: config.recall_mode,
        presentation_mode: config.presentation_mode,
        correction_policy: correctionPolicy,
        audio_set_id: config.audio_set_id || null,
        audio_set_version: config.audio_set_version || null,
        audio_set_checksum: config.audio_set_checksum || null,
        protocol_fingerprint_algorithm: config.protocol_fingerprint_algorithm,
        protocol_fingerprint_id: config.protocol_fingerprint_id,
        sequence_source: config.sequence_source,
        parallel_form_bank_id: config.parallel_form_bank_id || null,
        parallel_form_bank_version: config.parallel_form_bank_version || null,
        parallel_form_bank_checksum: config.parallel_form_bank_checksum || null,
        parallel_form_id: config.parallel_form_id || null,
        sequence_seed: config.sequence_seed,
        sequence_generator_id: config.sequence_generator_id,
        administration_id: config.administration_id,
        runtime_metadata_level: config.runtime_metadata_level,
        recovered_round_records: historicalRounds.length,
        newly_interrupted_round_ids: newlyInterruptedRoundIds,
        seed_replay_mismatch_count: seedReplayMismatchCount
    }, false);
    newlyInterruptedRoundIds.forEach((roundId) => {
        logEvent('round_interrupted_by_reload', {source_round_id: roundId}, false);
    });
    if (state.task_completed) {
        renderCompletedUi();
        if (
            state.task_stopped_for_telemetry_guard
            || state.task_stopped_for_presentation_failure
        ) {
            dom.taskHeading.textContent = text.finishSafely;
        }
        if (state.task_stopped_for_presentation_failure) setAlert(text.presentationFailed);
        updateTerminalDurabilityUi();
    } else {
        updateReadyUi();
        if (pendingPracticeFeedbackRound) {
            showPracticeFeedback(pendingPracticeFeedbackRound, true);
        }
    }
    if (newlyInterruptedRoundIds.length > 0 && !state.task_completed) {
        setAlert(text.resumed);
    }
    if (speechAudioEnabled && !runtimeMetadata.speech_synthesis_supported) {
        dom.start.disabled = true;
        setAlert(text.speechUnavailable);
    }
    if (recordedAudioEnabled && !state.task_completed) {
        dom.start.disabled = true;
        setStatus(text.audioLoading);
        logEvent('recorded_audio_preload_started', {
            audio_set_id: config.audio_set_id,
            audio_set_version: config.audio_set_version
        }, false);
        recordedAudioPlayer.preload().then(() => {
            recordedAudioReady = true;
            runtimeMetadata.recorded_audio_preloaded = true;
            runtimeMetadata.recorded_audio_preloaded_at = new Date().toISOString();
            logEvent('recorded_audio_preload_completed', {
                audio_set_id: config.audio_set_id,
                audio_set_version: config.audio_set_version
            }, false);
            if (['ready_practice', 'ready_task'].includes(state.mode)) updateReadyUi();
            scheduleSnapshot();
        }).catch((error) => {
            recordedAudioPreloadError = recordedAudioErrorCode(
                error,
                'recorded_audio_preload_error'
            );
            runtimeMetadata.recorded_audio_preloaded = false;
            runtimeMetadata.recorded_audio_preload_error = recordedAudioPreloadError;
            state.recorded_audio_error_count += 1;
            logEvent('recorded_audio_preload_error', {
                audio_set_id: config.audio_set_id,
                audio_set_version: config.audio_set_version,
                error: recordedAudioPreloadError
            }, false);
            if (['ready_practice', 'ready_task'].includes(state.mode)) updateReadyUi();
            setAlert(text.recordedAudioUnavailable);
            scheduleSnapshot();
        });
    }
    /* DOM-test initialization boundary. */
    syncHiddenFields();
    scheduleSnapshot();
}());
