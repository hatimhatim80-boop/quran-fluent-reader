package app.lovable.p9444b7b6261c4f408a4fa03f717ae338;

import android.Manifest;
import android.app.Activity;
import android.net.Uri;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.annotation.ActivityCallback;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;
import java.util.List;

/**
 * Native Android speech recognition for Quran recitation.
 *
 * Mirrors the approach that works on-device in the reference app: the system
 * SpeechRecognizer is driven directly with live partial results, Arabic biasing
 * strings and regular recognition turns. It is relaunched in place
 * whenever Android closes the session on silence.
 */
@CapacitorPlugin(
    name = "NoorSpeech",
    permissions = {
        @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = NoorSpeechPlugin.MIC)
    }
)
public class NoorSpeechPlugin extends Plugin {

    static final String MIC = "microphone";
    private static final long RESTART_DELAY_MS = 250;

    private final Handler main = new Handler(Looper.getMainLooper());
    private SpeechRecognizer recognizer;
    private Intent intent;
    private boolean running = false;
    private int generation = 0;
    private int silentTurns = 0;
    private boolean continuousReview;
    private final ReviewSpeechPolicy turns = new ReviewSpeechPolicy();
    private Runnable watchdog;
    private boolean restarting = false;
    private volatile String lastPartial = "";

    // ── public API ──────────────────────────────────────────────────────────

    @PluginMethod
    public void available(PluginCall call) {
        JSObject result = new JSObject();
        result.put("available", SpeechRecognizer.isRecognitionAvailable(getContext()));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            result.put("onDeviceAvailable", SpeechRecognizer.isOnDeviceRecognitionAvailable(getContext()));
        }
        result.put("sdk", Build.VERSION.SDK_INT);
        call.resolve(result);
    }

    @PluginMethod
    public void checkMicPermission(PluginCall call) {
        JSObject result = new JSObject();
        result.put("microphone", getPermissionState(MIC).toString());
        call.resolve(result);
    }

    @PluginMethod
    public void requestMicPermission(PluginCall call) {
        if (getPermissionState(MIC) == com.getcapacitor.PermissionState.GRANTED) {
            checkMicPermission(call);
            return;
        }
        requestPermissionForAlias(MIC, call, "micPermissionResult");
    }

    @PermissionCallback
    private void micPermissionResult(PluginCall call) {
        checkMicPermission(call);
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        try {
            getActivity().startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:" + getContext().getPackageName())));
            call.resolve();
        } catch (Exception e) {
            call.reject("SETTINGS_UNAVAILABLE", e);
        }
    }

    // Some devices provide the system dictation activity without exposing a
    // usable continuous RecognitionService. Both modes return real Arabic text.
    @PluginMethod
    public void dictate(PluginCall call) {
        main.post(() -> {
            Intent prompt = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            prompt.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            prompt.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "ar-SA");
            prompt.putExtra(RecognizerIntent.EXTRA_PROMPT, "سمّع الآية أو الكلمات المخفية");
            prompt.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
            try {
                startActivityForResult(call, prompt, "dictationResult");
            } catch (Exception e) {
                call.reject("SERVICE_NOT_AVAILABLE", e);
            }
        });
    }

    @ActivityCallback
    private void dictationResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null) {
            call.reject("CANCELLED");
            return;
        }
        ArrayList<String> matches = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
        JSObject answer = new JSObject();
        answer.put("text", firstMatch(matches));
        call.resolve(answer);
    }

    @PluginMethod
    public void start(final PluginCall call) {
        if (getPermissionState(MIC) != com.getcapacitor.PermissionState.GRANTED) {
            call.reject("INSUFFICIENT_PERMISSIONS");
            return;
        }
        if (!SpeechRecognizer.isRecognitionAvailable(getContext())) {
            call.reject("SERVICE_NOT_AVAILABLE");
            return;
        }

        final String language = call.getString("language", "ar-SA");
        final boolean continuous = Boolean.TRUE.equals(call.getBoolean("continuousReview", false));
        final boolean preferOffline = Boolean.TRUE.equals(call.getBoolean("preferOffline", false));
        final List<String> biasing = new ArrayList<>();
        JSArray strings = call.getArray("contextualStrings", null);
        if (strings != null) {
            try {
                for (Object value : strings.toList()) {
                    if (value != null && !value.toString().trim().isEmpty()) biasing.add(value.toString());
                }
            } catch (Exception ignored) { }
        }

        main.post(() -> {
            try {
                releaseRecognizer();
                running = true;
                continuousReview = continuous;
                turns.start();
                silentTurns = 0;
                restarting = false;
                lastPartial = "";
                intent = buildIntent(language, biasing, preferOffline);
                openTurn();
                call.resolve();
            } catch (Exception error) {
                running = false;
                turns.stop();
                releaseRecognizer();
                call.reject("CLIENT", error);
            }
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        main.post(() -> {
            running = false;
            turns.stop();
            clearWatchdog();
            if (recognizer == null || restarting) {
                releaseRecognizer();
                emitState("stopped");
            } else {
                try { recognizer.stopListening(); }
                catch (Exception ignored) { releaseRecognizer(); emitState("stopped"); }
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void forceStop(PluginCall call) {
        main.post(() -> {
            running = false;
            turns.stop();
            releaseRecognizer();
            emitState("stopped");
            call.resolve();
        });
    }

    @PluginMethod
    public void getLastPartialResult(PluginCall call) {
        JSObject result = new JSObject();
        result.put("text", lastPartial);
        call.resolve(result);
    }

    // ── internals ───────────────────────────────────────────────────────────

    private Intent buildIntent(String language, List<String> biasing, boolean preferOffline) {
        Intent recognizeIntent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        recognizeIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        recognizeIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, language);
        recognizeIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, language);
        recognizeIntent.putExtra("android.speech.extra.EXTRA_ADDITIONAL_LANGUAGES", new String[] { language });
        recognizeIntent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
        recognizeIntent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5);
        recognizeIntent.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getContext().getPackageName());
        recognizeIntent.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, preferOffline);
        if (continuousReview) {
            recognizeIntent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS,
                (long) ReviewSpeechPolicy.silenceLimit(Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU));
            recognizeIntent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS,
                (long) ReviewSpeechPolicy.POSSIBLE_PAUSE_MS);
            recognizeIntent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS,
                (long) ReviewSpeechPolicy.MINIMUM_MS);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                recognizeIntent.putExtra(RecognizerIntent.EXTRA_SEGMENTED_SESSION,
                    RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS);
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (!biasing.isEmpty()) {
                ArrayList<String> limited = new ArrayList<>(biasing.subList(0, Math.min(biasing.size(), 300)));
                recognizeIntent.putStringArrayListExtra(RecognizerIntent.EXTRA_BIASING_STRINGS, limited);
            }
        }
        return recognizeIntent;
    }

    // Refresh only the *next* recognition turn. Don't restart a live mic.
    @PluginMethod
    public void updateReviewHints(PluginCall call) {
        JSArray hints = call.getArray("contextualStrings", null);
        main.post(() -> {
            if (running && continuousReview && intent != null && hints != null
                    && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                ArrayList<String> words = new ArrayList<>();
                for (int i = 0; i < hints.length() && i < 100; ++i) {
                    String word = hints.optString(i, "").trim();
                    if (!word.isEmpty()) words.add(word);
                }
                intent.putStringArrayListExtra(RecognizerIntent.EXTRA_BIASING_STRINGS, words);
            }
            call.resolve();
        });
    }

    private void openTurn() {
        turns.newPhrase();
        if (recognizer == null) recognizer = SpeechRecognizer.createSpeechRecognizer(getContext());
        // Retire the previous listener even when reusing the bound service.
        recognizer.setRecognitionListener(new Turn(++generation));
        armWatchdog(ReviewSpeechPolicy.START_TIMEOUT_MS, "CLIENT");
        recognizer.startListening(new Intent(intent));
    }

    private void clearWatchdog() {
        if (watchdog != null) main.removeCallbacks(watchdog);
        watchdog = null;
    }

    private void armWatchdog(int delay, String error) {
        if (!continuousReview || !running || restarting) return;
        clearWatchdog();
        final int ticket = generation;
        watchdog = () -> {
            if (ticket == generation && running && !restarting) recoverTurn(error);
        };
        main.postDelayed(watchdog, delay);
    }

    // Some phone services reject or silently stall in segmented mode. Retry
    // regular partial-result turns without losing verified words in the UI.
    private void recoverTurn(String name) {
        if (!running || restarting) return;
        if ("CLIENT".equals(name) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.removeExtra(RecognizerIntent.EXTRA_SEGMENTED_SESSION);
            intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS,
                (long) ReviewSpeechPolicy.silenceLimit(false));
        }
        int delay = turns.retryDelay(name);
        if (delay >= 0) { scheduleRestart(delay, false); return; }
        running = false;
        turns.stop();
        releaseRecognizer();
        emitError(name, name);
    }

    private void releaseRecognizer() {
        clearWatchdog();
        ++generation;
        if (recognizer == null) return;
        try { recognizer.cancel(); } catch (Exception ignored) { }
        try { recognizer.destroy(); } catch (Exception ignored) { }
        recognizer = null;
    }

    /** Android closed the turn but the reciter has not stopped: reopen in place. */
    private void scheduleRestart() {
        // A successful final or end-of-segments is a terminal callback.
        // Reuse the service after those only. A timeout/error rebuilds it.
        scheduleRestart(continuousReview ? ReviewSpeechPolicy.NEXT_TURN_MS : RESTART_DELAY_MS, continuousReview);
    }

    private void scheduleRestart(long delay, boolean reuse) {
        if (!running || restarting) return;
        restarting = true;
        clearWatchdog();
        if (continuousReview) emitState("restarting");
        final int ticket = generation;
        main.postDelayed(() -> {
            if (ticket != generation) return;
            restarting = false;
            if (!running) return;
            try {
                if (!reuse) releaseRecognizer();
                openTurn();
            } catch (Exception error) {
                if (continuousReview) { recoverTurn("CLIENT"); return; }
                running = false;
                releaseRecognizer();
                emitError("CLIENT", String.valueOf(error.getMessage()));
            }
        }, delay);
    }

    private void emitState(String state) {
        JSObject payload = new JSObject();
        payload.put("state", state);
        notifyListeners("listeningState", payload);
    }

    private void emitError(String code, String message) {
        JSObject payload = new JSObject();
        payload.put("code", code);
        payload.put("message", message);
        notifyListeners("error", payload);
    }

    private String sendResults(Bundle results, boolean isFinal) {
        if (results == null) return "";
        ArrayList<String> matches = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        String text = firstMatch(matches);
        if (text.isEmpty()) return "";
        lastPartial = text;
        silentTurns = 0;
        turns.receivedText();
        // A trailing partial after onEndOfSpeech must not extend an
        // interrupted turn by the normal fourteen-second listening timeout.
        if (isFinal) turns.newPhrase();
        final int timeout = isFinal ? ReviewSpeechPolicy.RESULT_TIMEOUT_MS : turns.partialTimeout();
        armWatchdog(timeout, turns.isEnding() ? "CLIENT" : "SPEECH_TIMEOUT");
        JSObject payload = new JSObject();
        payload.put("text", text);
        JSArray alternatives = new JSArray();
        for (String value : matches) {
            if (value != null && !value.trim().isEmpty()) alternatives.put(value.trim());
            if (alternatives.length() >= 5) break;
        }
        payload.put("alternatives", alternatives);
        notifyListeners(isFinal ? "segmentResults" : "partialResults", payload);
        return text;
    }

    private static String firstMatch(List<String> matches) {
        if (matches != null) for (String value : matches) {
            if (value != null && !value.trim().isEmpty()) return value.trim();
        }
        return "";
    }

    private static String errorName(int code) {
        switch (code) {
            case SpeechRecognizer.ERROR_NETWORK_TIMEOUT: return "NETWORK_TIMEOUT";
            case SpeechRecognizer.ERROR_NETWORK: return "NETWORK";
            case SpeechRecognizer.ERROR_AUDIO: return "AUDIO";
            case SpeechRecognizer.ERROR_SERVER: return "SERVER";
            case SpeechRecognizer.ERROR_CLIENT: return "CLIENT";
            case SpeechRecognizer.ERROR_SPEECH_TIMEOUT: return "SPEECH_TIMEOUT";
            case SpeechRecognizer.ERROR_NO_MATCH: return "NO_MATCH";
            case SpeechRecognizer.ERROR_RECOGNIZER_BUSY: return "RECOGNIZER_BUSY";
            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS: return "INSUFFICIENT_PERMISSIONS";
            case SpeechRecognizer.ERROR_TOO_MANY_REQUESTS: return "TOO_MANY_REQUESTS";
            case SpeechRecognizer.ERROR_SERVER_DISCONNECTED: return "SERVER_DISCONNECTED";
            case SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED: return "LANGUAGE_NOT_SUPPORTED";
            case SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE: return "LANGUAGE_UNAVAILABLE";
            default: return String.valueOf(code);
        }
    }

    private final class Turn implements RecognitionListener {
        private final int ticket;
        private String lastSegment = "";
        Turn(int ticket) { this.ticket = ticket; }
        private boolean current() { return ticket == generation && !restarting; }
        @Override public void onReadyForSpeech(Bundle params) {
            if (!current()) return;
            armWatchdog(ReviewSpeechPolicy.RESULT_TIMEOUT_MS, "SPEECH_TIMEOUT");
            emitState("listening");
        }
        @Override public void onBeginningOfSpeech() {
            if (!current()) return;
            if (continuousReview && turns.isEnding()) emitState("newPhrase");
            turns.newPhrase();
            armWatchdog(ReviewSpeechPolicy.RESULT_TIMEOUT_MS, "CLIENT");
            emitState("speaking");
        }

        @Override public void onRmsChanged(float rmsdB) {
            if (!current()) return;
            JSObject payload = new JSObject();
            payload.put("level", rmsdB);
            notifyListeners("audioLevel", payload);
        }

        @Override public void onBufferReceived(byte[] buffer) { }
        @Override public void onEndOfSpeech() {
            if (!current() || !continuousReview || !running || turns.isEnding()) return;
            // Prepare hints while the current listener can still return a
            // final result. Do not stop or recreate a live segmented session.
            armWatchdog(turns.speechEnded(), "CLIENT");
            emitState("phraseEnd");
        }

        @Override public void onError(int code) {
            if (!current()) return;
            String name = errorName(code);
            if (continuousReview && running) { recoverTurn(name); return; }
            boolean silence = "NO_MATCH".equals(name) || "SPEECH_TIMEOUT".equals(name);
            if (running && silence && ++silentTurns < 2) { scheduleRestart(); return; }
            boolean report = running;
            running = false;
            releaseRecognizer();
            if (report) emitError(name, name);
            else emitState("stopped");
        }

        @Override public void onResults(Bundle results) {
            if (!current()) return;
            String text = results == null ? "" : firstMatch(results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION));
            if (!text.isEmpty() && !text.equals(lastSegment)) sendResults(results, true);
            if (running && text.isEmpty() && continuousReview) { recoverTurn("NO_MATCH"); return; }
            if (running) scheduleRestart();
            else { releaseRecognizer(); emitState("stopped"); }
        }

        @Override public void onPartialResults(Bundle partialResults) {
            if (!current()) return;
            if (!sendResults(partialResults, false).isEmpty()) lastSegment = "";
        }

        @Override public void onSegmentResults(Bundle segmentResults) {
            if (!current()) return;
            lastSegment = sendResults(segmentResults, true);
        }

        @Override public void onEndOfSegmentedSession() {
            if (!current()) return;
            if (running) scheduleRestart();
            else { releaseRecognizer(); emitState("stopped"); }
        }

        @Override public void onEvent(int eventType, Bundle params) { }
    }

    @Override
    protected void handleOnPause() {
        if (continuousReview && running) {
            running = false;
            turns.stop();
            releaseRecognizer();
            emitState("stopped");
        }
        super.handleOnPause();
    }

    @Override
    protected void handleOnDestroy() {
        running = false;
        turns.stop();
        main.post(this::releaseRecognizer);
        super.handleOnDestroy();
    }
}
