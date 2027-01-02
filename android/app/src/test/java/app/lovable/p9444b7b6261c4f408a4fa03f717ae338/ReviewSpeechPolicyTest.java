package app.lovable.p9444b7b6261c4f408a4fa03f717ae338;

import static org.junit.Assert.*;
import org.junit.Test;

public class ReviewSpeechPolicyTest {
    @Test public void shortTurnsAndPausesDoNotEndAReview() {
        ReviewSpeechPolicy policy = new ReviewSpeechPolicy();
        policy.start();
        for (int i = 0; i < 20; i++) {
            assertTrue(policy.retryDelay("NO_MATCH") > 0);
            assertTrue(policy.retryDelay("SPEECH_TIMEOUT") > 0);
        }
        policy.receivedText();
        assertEquals(100, policy.retryDelay("NO_MATCH"));
        assertTrue(ReviewSpeechPolicy.POSSIBLE_PAUSE_MS < ReviewSpeechPolicy.COMPLETE_PAUSE_MS);
        assertTrue(ReviewSpeechPolicy.NEXT_TURN_MS < 100);
        policy.stop();
        assertEquals(-1, policy.retryDelay("NO_MATCH"));
        assertEquals(-1, policy.retryDelay("NETWORK"));
    }

    @Test public void latePartialAfterWaqfCannotRestoreTheLongListeningWatchdog() {
        ReviewSpeechPolicy p = new ReviewSpeechPolicy();
        p.start();
        assertTrue(ReviewSpeechPolicy.COMPLETE_PAUSE_MS < 1100);
        assertEquals(ReviewSpeechPolicy.RESULT_TIMEOUT_MS,p.partialTimeout());
        assertTrue(p.speechEnded() <= 1000);
        assertTrue(p.isEnding());
        assertEquals(ReviewSpeechPolicy.END_TIMEOUT_MS,p.partialTimeout());
        p.newPhrase();
        assertFalse(p.isEnding());
        assertEquals(ReviewSpeechPolicy.EMPTY_END_TIMEOUT_MS,p.speechEnded());
        assertTrue(ReviewSpeechPolicy.EMPTY_END_TIMEOUT_MS > ReviewSpeechPolicy.END_TIMEOUT_MS);
        assertEquals(ReviewSpeechPolicy.END_TIMEOUT_MS,p.partialTimeout());
        p.newPhrase();
        assertEquals(ReviewSpeechPolicy.RESULT_TIMEOUT_MS,p.partialTimeout());
        p.stop();
        assertEquals(-1,p.retryDelay("CLIENT"));
    }

    @Test public void aBreathCanStayInTheActiveSegmentWithoutSlowingFallback() {
        assertTrue(ReviewSpeechPolicy.silenceLimit(true) >= 1500);
        assertEquals(950,ReviewSpeechPolicy.silenceLimit(false));
        assertTrue(ReviewSpeechPolicy.NEXT_TURN_MS <= 40);
        ReviewSpeechPolicy p = new ReviewSpeechPolicy();
        p.start();
        p.partialTimeout();
        p.speechEnded();
        p.newPhrase();
        assertFalse(p.isEnding());
        assertEquals(ReviewSpeechPolicy.RESULT_TIMEOUT_MS,p.partialTimeout());
    }

    @Test public void transientFailuresBackOffButPermissionsAreNeverRetried() {
        ReviewSpeechPolicy policy = new ReviewSpeechPolicy();
        policy.start();
        assertEquals(200, policy.retryDelay("NETWORK_TIMEOUT"));
        assertEquals(400, policy.retryDelay("RECOGNIZER_BUSY"));
        policy.receivedText();
        assertEquals(200, policy.retryDelay("CLIENT"));
        assertEquals(400, policy.retryDelay("NETWORK"));
        assertEquals(800, policy.retryDelay("SERVER_DISCONNECTED"));
        assertEquals(1600, policy.retryDelay("CLIENT"));
        assertEquals(-1, policy.retryDelay("CLIENT"));
        policy.start();
        assertEquals(-1, policy.retryDelay("INSUFFICIENT_PERMISSIONS"));
        assertEquals(-1, policy.retryDelay("LANGUAGE_UNAVAILABLE"));
        assertEquals(-1, policy.retryDelay("TOO_MANY_REQUESTS"));
    }
}
