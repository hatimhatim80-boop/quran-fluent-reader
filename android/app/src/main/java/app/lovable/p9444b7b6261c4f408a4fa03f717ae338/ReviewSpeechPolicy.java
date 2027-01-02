package app.lovable.p9444b7b6261c4f408a4fa03f717ae338;

/** Turn-level retry policy for an explicitly active review. */
final class ReviewSpeechPolicy {
    // Give segmented recognizers room for a breath at waqf while keeping
    // partial words live. Final-only fallback services keep the short limit.
    static final int SEGMENT_PAUSE_MS = 1650;
    static final int COMPLETE_PAUSE_MS = 950;
    static final int POSSIBLE_PAUSE_MS = 550;
    static final int MINIMUM_MS = 550;
    static final int NEXT_TURN_MS = 40;
    static final int START_TIMEOUT_MS = 8000;
    static final int RESULT_TIMEOUT_MS = 14000;
    // Once an interim result is on screen there is no reason to wait 4.5s
    // for a missing final. Allow extra time for final-only recognizers.
    static final int END_TIMEOUT_MS = 900;
    static final int EMPTY_END_TIMEOUT_MS = 2100;
    static int silenceLimit(boolean segmented) {
        return segmented ? SEGMENT_PAUSE_MS : COMPLETE_PAUSE_MS;
    }

    private boolean ended;
    private boolean partial;

    void newPhrase() { ended = false; partial = false; }
    boolean isEnding() { return ended; }
    int speechEnded() {
        ended = true;
        return partial ? END_TIMEOUT_MS : EMPTY_END_TIMEOUT_MS;
    }
    int partialTimeout() {
        partial = true;
        return ended ? END_TIMEOUT_MS : RESULT_TIMEOUT_MS;
    }
    private int failures;
    private int quietTurns;
    private boolean active;

    void start() { active = true; newPhrase(); receivedText(); }
    void stop() { active = false; }
    void receivedText() { failures = 0; quietTurns = 0; }

    int retryDelay(String code) {
        if (!active) return -1;
        switch (code) {
            case "SPEECH_TIMEOUT":
            case "NO_MATCH":
                // Throttle services that return immediately, preserving the session.
                return Math.min(800, 100 * Math.min(8, ++quietTurns));
            case "NETWORK":
            case "NETWORK_TIMEOUT":
            case "RECOGNIZER_BUSY":
            case "SERVER_DISCONNECTED":
            case "SERVER":
            case "CLIENT":
                if (++failures > 4) return -1;
                return 200 << (failures - 1);
            default:
                return -1;
        }
    }
}
