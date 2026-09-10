'use strict';

// Public frontend demo: task state exists only in memory for the current tab.
window.DSB_STANDALONE_OPTIONS = {
    config: {
        protocol_id: 'fixed',
        recall_mode: 'backward',
        presentation_mode: 'dual',
        language: 'en',
        initial_span: 3,
        max_span: 9,
        num_task_rounds: 14,
        num_practice_rounds: 1,
        task_rounds_per_span: 2,
        staircase_pass_threshold: 1,
        adaptive_min_span: 2,
        adaptive_target_reversals: 6,
        adaptive_discard_reversals: 2,
        digit_duration_ms: 1000,
        inter_stimulus_interval_ms: 0,
        start_delay_ms: 1000,
        response_timeout_ms: 0,
        correction_policy: 'editable',
        allow_zero: false,
        no_adjacent_repeats: true,
        sequence_source: 'generated',
        parallel_form_id: '',
        sequence_seed: 'public-website-demo-v1-1',
        administration_id: 'website-demo',
        runtime_metadata_level: 'none'
    },

    async saveCheckpoint() {
        return {stored: true, stored_at: 'volatile_demo_memory'};
    },

    async onComplete() {
        return undefined;
    }
};
