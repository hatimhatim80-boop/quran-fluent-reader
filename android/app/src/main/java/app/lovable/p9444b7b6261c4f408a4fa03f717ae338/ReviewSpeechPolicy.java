package app.lovable.p9444b7b6261c4f408a4fa03f717ae338;

/** Turn-level retry policy for an explicitly active review. */
final class ReviewSpeechPolicy {
    static final int COMPLETE_PAUSE_MS = 1800;
    static final int POSSIBLE_PAUSE_MS = 1050;
    static final int MINIMUM_MS = 1500;
    static final int NEXT_TURN_MS = 65;
    static final int START_TIMEOUT_MS = 8000;
    static final int RESULT_TIMEOUT_MS = 14000;
    static final int END_TIMEOUT_MS = 4500;
    private int failures;
    private int quietTurns;
    private boolean active;

    void start() { active = true; receivedText(); }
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
