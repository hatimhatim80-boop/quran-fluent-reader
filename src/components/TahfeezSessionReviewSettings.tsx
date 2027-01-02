import React, { useEffect } from 'react';
import { useTahfeezStore } from '@/stores/tahfeezStore';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';

interface TahfeezSessionReviewSettingsProps {
  showDebugBadge?: boolean;
  wordCards?: boolean;
  section?: 'all' | 'hiding' | 'colors';
}

export function TahfeezSessionReviewSettings({ showDebugBadge: _showDebugBadge = false, wordCards = false, section = 'all' }: TahfeezSessionReviewSettingsProps) {
  const {
    reviewMode,
    setReviewMode,
    hiddenAyatCount,
    setHiddenAyatCount,
    setAyahCount,
    hiddenWordsMode,
    setHiddenWordsMode,
    hiddenWordsCount,
    setHiddenWordsCount,
    hiddenWordsPercentage,
    setHiddenWordsPercentage,
    distributionMode,
    setDistributionMode,
    setAutoBlankMode,
    wordBlankPosition,
    setWordBlankPosition,
    revealedAyahColor,
    setRevealedAyahColor,
    revealedAyahStyle,
    setRevealedAyahStyle,
    showHiddenWordsPreview,
    setShowHiddenWordsPreview,
  } = useTahfeezStore();

  const applyAyahCountMode = () => setAutoBlankMode('ayah-count');

  // Force autoBlankMode='ayah-count' on mount so the distributed engine is always used
  useEffect(() => {
    setAutoBlankMode('ayah-count');
  }, [setAutoBlankMode]);

  return (
    <div className="bg-card border border-border rounded-lg p-3 space-y-3 font-arabic" dir="rtl" data-testid="tahfeez-session-review-settings">

      {section !== 'colors' && <>
      {wordCards ? <p className="text-xs leading-6 text-muted-foreground">تبدأ بطاقات الكلمات من الكلمة المحددة. لمراجعة آيات متتالية اختر «آيات» عند إعداد الجلسة.</p> :
      <div className="space-y-1.5">
        <p className="text-xs text-muted-foreground">نوع المراجعة</p>
        <div className="flex flex-wrap gap-1.5">
          <Button
            variant={reviewMode === 'ayah' ? 'default' : 'outline'}
            aria-pressed={reviewMode === 'ayah'}
            size="sm"
            className="text-[11px] h-7 px-2.5 transition-none"
            onClick={() => {
              setReviewMode('ayah');
              applyAyahCountMode();
            }}
          >
            إخفاء آيات
          </Button>
          <Button
            variant={reviewMode === 'word' ? 'default' : 'outline'}
            aria-pressed={reviewMode === 'word'}
            size="sm"
            className="text-[11px] h-7 px-2.5 transition-none"
            onClick={() => {
              setReviewMode('word');
              applyAyahCountMode();
            }}
          >
            إخفاء كلمات
          </Button>
          <Button
            variant={reviewMode === 'mixed' ? 'default' : 'outline'}
            aria-pressed={reviewMode === 'mixed'}
            size="sm"
            className="text-[11px] h-7 px-2.5 transition-none"
            onClick={() => {
              setReviewMode('mixed');
              applyAyahCountMode();
            }}
          >
            مختلط
          </Button>
        </div>
      </div>}

      {/* Hidden ayat count — shown for ayah and mixed modes */}
      {!wordCards && (reviewMode === 'ayah' || reviewMode === 'mixed') && (
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold">عدد الآيات المتتالية</span>
            <span className="text-primary font-bold tabular-nums" data-testid="hidden-ayah-count">{hiddenAyatCount}</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {[1, 2, 3, 4, 5, 10, 15].map((n) => (
              <Button
                key={n}
                data-testid={'hide-ayat-' + n}
                aria-pressed={hiddenAyatCount === n}
                variant={hiddenAyatCount === n ? 'default' : 'outline'}
                size="sm"
                className="text-sm h-9 px-1 min-w-[2rem] flex-1 transition-none"
                onClick={() => {
                  setHiddenAyatCount(n);
                  setAyahCount(n);
                  applyAyahCountMode();
                }}
              >
                {n}
              </Button>
            ))}
          </div>
          <Slider
            className="py-2"
            aria-label="عدد الآيات المتتالية"
            value={[hiddenAyatCount]}
            onValueChange={([v]) => {
              setHiddenAyatCount(v);
              setAyahCount(v);
              applyAyahCountMode();
            }}
            min={1}
            max={15}
            step={1}
          />
          <p className="text-xs leading-5 text-muted-foreground">
            {reviewMode === 'ayah' ? 'تُخفى الآيات كاملة وتظهر كل كلمة عند تسميعها.' : 'تُخفى الكلمات المحددة من كل آية وتظهر بالتسميع.'}
            {' '}تقتصر المجموعة على الآيات المتاحة في نطاق الجلسة.
          </p>
        </div>
      )}

      {/* Word hiding settings — shown for word and mixed modes */}
      {(wordCards || reviewMode === 'word' || reviewMode === 'mixed') && (
      <>
      {!wordCards && <div className="space-y-1.5">
        <p className="text-xs text-muted-foreground">وضع الكلمات</p>
        <div className="flex flex-wrap gap-1.5">
          <Button
            variant={hiddenWordsMode === 'fixed-count' ? 'default' : 'outline'}
            size="sm"
            className="text-[11px] h-7 px-2.5"
            onClick={() => {
              setHiddenWordsMode('fixed-count');
              applyAyahCountMode();
            }}
          >
            عدد ثابت
          </Button>
          <Button
            variant={hiddenWordsMode === 'percentage' ? 'default' : 'outline'}
            size="sm"
            className="text-[11px] h-7 px-2.5"
            onClick={() => {
              setHiddenWordsMode('percentage');
              applyAyahCountMode();
            }}
          >
            نسبة مئوية
          </Button>
        </div>
      </div>}

      <div className="space-y-1">
        <label className="text-xs text-muted-foreground">
          عدد الكلمات المخفية <span className="text-primary font-bold">{hiddenWordsCount}</span>
        </label>
        <div className="flex flex-wrap gap-1.5">
          {[1, 2, 3, 5, 10].map((n) => (
            <Button
              key={n}
              data-testid={'hide-words-' + n}
              variant={hiddenWordsCount === n ? 'default' : 'outline'}
              size="sm"
              className="text-[11px] h-7 px-3 min-w-[2.2rem]"
              disabled={!wordCards && hiddenWordsMode !== 'fixed-count'}
              onClick={() => {
                setHiddenWordsCount(n);
                applyAyahCountMode();
              }}
            >
              {n}
            </Button>
          ))}
        </div>
        <Slider
          value={[hiddenWordsCount]}
          onValueChange={([v]) => {
            setHiddenWordsCount(v);
            applyAyahCountMode();
          }}
          min={1}
          max={20}
          step={1}
          disabled={!wordCards && hiddenWordsMode !== 'fixed-count'}
        />
      </div>

      {!wordCards && hiddenWordsMode === 'percentage' && (
        <div className="space-y-1">
          <label className="text-xs text-muted-foreground">
            النسبة المئوية: <span className="text-primary font-bold">{hiddenWordsPercentage}%</span>
          </label>
          <Slider
            value={[hiddenWordsPercentage]}
            onValueChange={([v]) => {
              setHiddenWordsPercentage(v);
              applyAyahCountMode();
            }}
            min={5}
            max={90}
            step={5}
          />
        </div>
      )}

      {!wordCards && <>
      <div className="space-y-1.5">
        <p className="text-xs text-muted-foreground">طريقة التوزيع</p>
        <div className="flex flex-wrap gap-1.5">
          {[
            { value: 'sequential' as const, label: 'متتابع' },
            { value: 'page-scattered' as const, label: 'موزع بالصفحة' },
            { value: 'range-scattered' as const, label: 'موزع بالنطاق' },
            { value: 'scope-scattered' as const, label: 'موزع بالنطاق الكامل' },
          ].map((opt) => (
            <Button
              key={opt.value}
              variant={distributionMode === opt.value ? 'default' : 'outline'}
              size="sm"
              className="text-[11px] h-7 px-2.5"
              onClick={() => {
                setDistributionMode(opt.value);
                applyAyahCountMode();
              }}
            >
              {opt.label}
            </Button>
          ))}
        </div>
      </div>

      {/* Word blank position */}
      <div className="space-y-1.5">
          <p className="text-xs text-muted-foreground">موضع الكلمات المخفية</p>
          <div className="flex flex-wrap gap-1.5">
            {[
              { value: 'start' as const, label: 'من الأول' },
              { value: 'middle' as const, label: 'من الوسط' },
              { value: 'end' as const, label: 'من الآخر' },
              { value: 'mixed' as const, label: 'مختلط' },
            ].map((opt) => (
              <Button
                key={opt.value}
                data-testid={'blank-position-' + opt.value}
                variant={wordBlankPosition === opt.value ? 'default' : 'outline'}
                size="sm"
                className="text-[11px] h-7 px-2.5"
                onClick={() => {
                  setWordBlankPosition(opt.value);
                  applyAyahCountMode();
                }}
              >
                {opt.label}
              </Button>
            ))}
          </div>
        </div>
      </>}
      </>
      )}

      </>}
      {section !== 'hiding' && <>
      {/* Revealed ayah highlight settings */}
      <div className="space-y-1.5 border-t border-border pt-3">
        <p className="text-xs text-muted-foreground">تمييز الآية بعد كشفها</p>
        <div className="flex flex-wrap gap-1.5">
          {([
            { value: 'primary' as const, label: 'أساسي' },
            { value: 'green' as const, label: 'أخضر' },
            { value: 'blue' as const, label: 'أزرق' },
            { value: 'orange' as const, label: 'برتقالي' },
            { value: 'purple' as const, label: 'بنفسجي' },
          ] as const).map((opt) => (
            <Button
              key={opt.value}
              variant={revealedAyahColor === opt.value ? 'default' : 'outline'}
              size="sm"
              className="text-[11px] h-7 px-2.5"
              onClick={() => setRevealedAyahColor(opt.value)}
            >
              {opt.label}
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {([
            { value: 'text-only' as const, label: 'لون النص' },
            { value: 'background' as const, label: 'خلفية' },
            { value: 'border' as const, label: 'إطار' },
          ] as const).map((opt) => (
            <Button
              key={opt.value}
              variant={revealedAyahStyle === opt.value ? 'default' : 'outline'}
              size="sm"
              className="text-[11px] h-7 px-2.5"
              onClick={() => setRevealedAyahStyle(opt.value)}
            >
              {opt.label}
            </Button>
          ))}
        </div>
      </div>

      </>}
      {section !== 'colors' && <>
      {/* Hidden words preview toggle */}
      <div className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2">
        <div className="space-y-0.5">
          <p className="text-xs text-foreground">إظهار الكلمات المخفية أسفل الصفحة</p>
          <p className="text-[11px] text-muted-foreground">معطّل افتراضيًا حتى لا تُكشف الإجابة أثناء المراجعة.</p>
        </div>
        <Switch checked={showHiddenWordsPreview} onCheckedChange={setShowHiddenWordsPreview} />
      </div>
      </>}

    </div>
  );
}