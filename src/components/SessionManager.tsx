import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpen, GraduationCap, Plus, Play, Archive, Trash2, RotateCcw, Clock, ChevronDown, ChevronUp, Save, FolderOpen, FolderPlus, ArrowRightLeft, Pencil } from 'lucide-react';
import { useSessionsStore, Session, SessionSection, SessionGroup } from '@/stores/sessionsStore';
import { isGhareebSession, parsePageRange, sessionUrl } from '@/utils/ghareebSessionSafety';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import { pickSaveFile, autoSaveToFile, downloadAsFile, isFileSystemAccessSupported, hasActiveFileHandle } from '@/services/fileAutoSave';

function timeAgo(ts: number): string {
  const diff = Date.now() - ts;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'الآن';
  if (mins < 60) return `منذ ${mins} د`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `منذ ${hrs} س`;
  const days = Math.floor(hrs / 24);
  return `منذ ${days} يوم`;
}

function SectionsList({ session }: { session: Session }) {
  const { addSection, removeSection, updateSection } = useSessionsStore();
  const [showAdd, setShowAdd] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newStart, setNewStart] = useState('1');
  const [newEnd, setNewEnd] = useState('');

  const sections = session.sections || [];

  const handleAdd = () => {
    if (!newTitle.trim()) return;
    addSection(session.id, newTitle.trim(), parseInt(newStart) || 1, newEnd ? parseInt(newEnd) || undefined : undefined);
    setNewTitle('');
    setNewStart('1');
    setNewEnd('');
    setShowAdd(false);
  };

  if (sections.length === 0 && !showAdd) {
    return (
      <button
        onClick={() => setShowAdd(true)}
        className="text-[9px] font-arabic text-muted-foreground hover:text-primary transition-colors"
      >
        + قسم فرعي
      </button>
    );
  }

  return (
    <div className="mt-1.5 space-y-1">
      <button onClick={() => setExpanded(!expanded)} className="flex items-center gap-1 text-[10px] font-arabic text-muted-foreground hover:text-foreground">
        {expanded ? <ChevronUp className="w-2.5 h-2.5" /> : <ChevronDown className="w-2.5 h-2.5" />}
        {sections.length} قسم فرعي
      </button>

      {expanded && (
        <div className="space-y-1 mr-3 border-r border-border/50 pr-2">
          {sections.map(sec => (
            <div key={sec.id} className="flex items-center gap-2 text-[10px] font-arabic">
              <span className="font-semibold text-foreground truncate flex-1">{sec.title}</span>
              <span className="text-muted-foreground">ص{sec.startPage}{sec.endPage ? `→${sec.endPage}` : ''}</span>
              <button onClick={() => removeSection(session.id, sec.id)} className="text-destructive hover:text-destructive/80">
                <Trash2 className="w-2.5 h-2.5" />
              </button>
            </div>
          ))}
          <button onClick={() => setShowAdd(true)} className="text-[9px] font-arabic text-primary hover:text-primary/80">
            + إضافة قسم
          </button>
        </div>
      )}

      {showAdd && (
        <div className="mr-3 border-r border-border/50 pr-2 space-y-1.5 py-1.5">
          <Input value={newTitle} onChange={e => setNewTitle(e.target.value)} placeholder="عنوان القسم" className="h-7 text-xs font-arabic" dir="rtl" />
          <div className="flex gap-1.5">
            <Input type="number" min={1} max={604} value={newStart} onChange={e => setNewStart(e.target.value)} placeholder="من" className="h-7 text-xs text-center w-16" />
            <Input type="number" min={1} max={604} value={newEnd} onChange={e => setNewEnd(e.target.value)} placeholder="إلى" className="h-7 text-xs text-center w-16" />
            <Button size="sm" variant="ghost" onClick={handleAdd} disabled={!newTitle.trim()} className="h-7 text-xs font-arabic px-2">
              <Plus className="w-3 h-3" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function SessionCard({ session, onContinue }: { session: Session; onContinue: (s: Session) => void }) {
  const { archiveSession, groups, moveSessionToGroup } = useSessionsStore();
  const [showMove, setShowMove] = useState(false);

  return (
    <div className="page-frame p-3 space-y-1 group">
      <div className="flex items-center gap-3">
        <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
          isGhareebSession(session.type) ? 'bg-primary/10' : 'bg-accent/50'
        }`}>
          {isGhareebSession(session.type) 
            ? <BookOpen className="w-4 h-4 text-primary" />
            : <GraduationCap className="w-4 h-4 text-primary" />
          }
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-arabic font-semibold text-foreground break-words leading-6">{session.name}</p>
          <p className="text-[10px] font-arabic text-muted-foreground">
            ص {session.currentPage}
            {session.endPage && ` → ${session.endPage}`}
            {' · '}
            <Clock className="w-2.5 h-2.5 inline" /> {timeAgo(session.updatedAt)}
          </p>
          <SectionsList session={session} />
        </div>
        {groups.length > 0 && (
          <button
            onClick={() => setShowMove(!showMove)}
            className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors shrink-0 ${showMove ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground hover:bg-muted/60'}`}
            title="نقل لمجموعة"
          >
            <ArrowRightLeft className="w-3.5 h-3.5" />
          </button>
        )}
        <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
          <button
            onClick={() => archiveSession(session.id)}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
            title="أرشفة"
          >
            <Archive className="w-3.5 h-3.5" />
          </button>
        </div>
        <Button size="sm" variant="ghost" onClick={() => onContinue(session)} className="shrink-0 gap-1 text-xs font-arabic">
          <Play className="w-3 h-3" />
          متابعة
        </Button>
      </div>
      {showMove && groups.length > 0 && (
        <div className="flex flex-wrap gap-1 mt-2 pt-2 border-t border-border/50">
          <button
            onClick={() => { moveSessionToGroup(session.id, undefined); setShowMove(false); }}
            className={`text-[9px] font-arabic px-2 py-1 rounded-md border transition-colors ${!session.groupId ? 'bg-primary/10 border-primary text-primary' : 'border-border text-muted-foreground hover:text-foreground'}`}
          >
            بدون مجموعة
          </button>
          {groups.map(g => (
            <button
              key={g.id}
              onClick={() => { moveSessionToGroup(session.id, g.id); setShowMove(false); }}
              className={`text-[9px] font-arabic px-2 py-1 rounded-md border transition-colors ${session.groupId === g.id ? 'bg-primary/10 border-primary text-primary' : 'border-border text-muted-foreground hover:text-foreground'}`}
            >
              {g.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function SessionManager() {
  const { sessions, groups, createSession, archiveSession, unarchiveSession, deleteSession, setActiveSession, addGroup, renameGroup, deleteGroup } = useSessionsStore();
  const navigate = useNavigate();
  const [showCreate, setShowCreate] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [showGroupCreate, setShowGroupCreate] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editGroupName, setEditGroupName] = useState('');
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState<'ghareeb' | 'tahfeez'>('ghareeb');
  const [newStartPage, setNewStartPage] = useState('1');
  const [newEndPage, setNewEndPage] = useState('');
  const [newGroupId, setNewGroupId] = useState<string>('');
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(() => {
    try { return JSON.parse(localStorage.getItem('sessions-collapsed-groups') || '{}'); } catch { return {}; }
  });
  const [ungroupedCollapsed, setUngroupedCollapsed] = useState<boolean>(() => localStorage.getItem('sessions-ungrouped-collapsed') === '1');

  const toggleGroup = (id: string) => {
    setCollapsedGroups(prev => {
      const next = { ...prev, [id]: !prev[id] };
      localStorage.setItem('sessions-collapsed-groups', JSON.stringify(next));
      return next;
    });
  };

  const toggleUngrouped = () => {
    setUngroupedCollapsed(prev => {
      localStorage.setItem('sessions-ungrouped-collapsed', prev ? '0' : '1');
      return !prev;
    });
  };

  const activeSessions = sessions.filter(s => !s.archived);
  const archivedSessions = sessions.filter(s => s.archived);

  // Group sessions
  const ungroupedSessions = activeSessions.filter(s => !s.groupId);
  const groupedSessions = groups.map(g => ({
    group: g,
    sessions: activeSessions.filter(s => s.groupId === g.id),
  }));

  const handleCreate = () => {
    if (!newName.trim()) return;
    if(!useSessionsStore.persist.hasHydrated()){toast.info('انتظر اكتمال تحميل الجلسات');return;}
    const range = parsePageRange(newStartPage,newEndPage);
    if(!range){toast.error('حدد صفحات صحيحة من 1 إلى 604، والنهاية لا تسبق البداية.');return;}
    const id = createSession(newName.trim(), newType, range.start, range.end, newGroupId && newGroupId !== 'none' ? newGroupId : undefined);
    setShowCreate(false);
    setNewName('');
    setNewStartPage('1');
    setNewEndPage('');
    setNewGroupId('');
    if(newType === 'ghareeb') navigate(sessionUrl({id,type:newType},false));
    else {localStorage.setItem('quran-app-tahfeez-start-page',String(range.start));navigate('/tahfeez?sessionId='+encodeURIComponent(id));}
  };

  const handleContinue = (session: Session) => {
    setActiveSession(session.id);
    useSessionsStore.getState().markSessionResumed(session.id);
    if (!isGhareebSession(session.type) && session.type !== 'tahfeez-memorize') localStorage.setItem('quran-app-tahfeez-start-page', String(session.currentPage));
    navigate(sessionUrl(session));
  };

  const handleAddGroup = () => {
    if (!newGroupName.trim()) return;
    addGroup(newGroupName.trim());
    setNewGroupName('');
    setShowGroupCreate(false);
    toast.success('تم إنشاء المجموعة');
  };

  const handleSaveToFile = async () => {
    const data = {
      exportedAt: new Date().toISOString(),
      sessions,
    };
    if (isFileSystemAccessSupported() && !hasActiveFileHandle()) {
      const ok = await pickSaveFile();
      if (ok) {
        await autoSaveToFile(data);
        toast.success('تم ربط الملف - سيتم الحفظ التلقائي');
      }
    } else if (hasActiveFileHandle()) {
      await autoSaveToFile(data);
      toast.success('تم الحفظ');
    } else {
      downloadAsFile(data);
      toast.success('تم تحميل الملف');
    }
  };

  const renderSessionList = (sessionList: Session[]) => (
    sessionList.map(session => (
      <SessionCard key={session.id} session={session} onContinue={handleContinue} />
    ))
  );

  return (
    <div className="space-y-3">
      {/* Header */}
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold font-arabic text-foreground">الجلسات</h3>
        <div className="flex gap-1.5">
          <button
            onClick={handleSaveToFile}
            className="text-[10px] font-arabic text-muted-foreground hover:text-foreground transition-colors flex items-center gap-1"
            title="حفظ في ملف"
          >
            <Save className="w-3 h-3" />
            حفظ
          </button>
          <button
            onClick={() => setShowGroupCreate(true)}
            className="text-[10px] font-arabic text-muted-foreground hover:text-foreground transition-colors flex items-center gap-1"
            title="إضافة مجموعة"
          >
            <FolderPlus className="w-3 h-3" />
            مجموعة
          </button>
          {archivedSessions.length > 0 && (
            <button
              onClick={() => setShowArchived(!showArchived)}
              className="text-[10px] font-arabic text-muted-foreground hover:text-foreground transition-colors flex items-center gap-1"
            >
              <Archive className="w-3 h-3" />
              الأرشيف ({archivedSessions.length})
            </button>
          )}
          <button
            onClick={() => setShowCreate(true)}
            className="text-[10px] font-arabic text-primary hover:text-primary/80 transition-colors flex items-center gap-1"
          >
            <Plus className="w-3 h-3" />
            جلسة جديدة
          </button>
        </div>
      </div>

      {/* Group create inline */}
      {showGroupCreate && (
        <div className="flex gap-2 items-center">
          <Input
            value={newGroupName}
            onChange={e => setNewGroupName(e.target.value)}
            placeholder="اسم المجموعة"
            className="h-8 text-xs font-arabic flex-1"
            dir="rtl"
            onKeyDown={e => e.key === 'Enter' && handleAddGroup()}
          />
          <Button size="sm" variant="default" onClick={handleAddGroup} disabled={!newGroupName.trim()} className="h-8 text-xs font-arabic px-3">
            إضافة
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setShowGroupCreate(false)} className="h-8 text-xs font-arabic px-2">
            إلغاء
          </Button>
        </div>
      )}

      {/* Grouped sessions */}
      {groupedSessions.map(({ group, sessions: groupSessions }) => (
        <div key={group.id} className="space-y-2">
          <div className="flex items-center gap-2">
            <button
              onClick={() => toggleGroup(group.id)}
              className="text-muted-foreground hover:text-foreground"
              title={collapsedGroups[group.id] ? 'فتح' : 'طي'}
            >
              {collapsedGroups[group.id] ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
            </button>
            <FolderOpen className="w-3.5 h-3.5 text-primary" />
            {editingGroupId === group.id ? (
              <div className="flex gap-1 items-center flex-1">
                <Input
                  value={editGroupName}
                  onChange={e => setEditGroupName(e.target.value)}
                  className="h-6 text-xs font-arabic flex-1"
                  dir="rtl"
                  onKeyDown={e => {
                    if (e.key === 'Enter') { renameGroup(group.id, editGroupName); setEditingGroupId(null); }
                    if (e.key === 'Escape') setEditingGroupId(null);
                  }}
                  autoFocus
                />
              </div>
            ) : (
              <button onClick={() => toggleGroup(group.id)} className="text-xs font-arabic font-bold text-foreground flex-1 text-right">
                {group.name} <span className="text-muted-foreground font-normal">({groupSessions.length})</span>
              </button>
            )}
            <button
              onClick={() => { setEditingGroupId(group.id); setEditGroupName(group.name); }}
              className="text-muted-foreground hover:text-foreground"
              title="تعديل"
            >
              <Pencil className="w-3 h-3" />
            </button>
            <button
              onClick={() => { if (confirm('حذف المجموعة؟ ستبقى الجلسات بدون مجموعة.')) deleteGroup(group.id); }}
              className="text-muted-foreground hover:text-destructive"
              title="حذف المجموعة"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
          {!collapsedGroups[group.id] && (
            <div className="mr-4 space-y-2">
              {groupSessions.length === 0 && (
                <p className="text-[10px] font-arabic text-muted-foreground">لا توجد جلسات في هذه المجموعة</p>
              )}
              {renderSessionList(groupSessions)}
            </div>
          )}
        </div>
      ))}

      {/* Ungrouped sessions */}
      {ungroupedSessions.length > 0 && groups.length > 0 && (
        <div className="space-y-2">
          <button onClick={toggleUngrouped} className="flex items-center gap-2 text-xs font-arabic font-bold text-muted-foreground hover:text-foreground">
            {ungroupedCollapsed ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
            بدون مجموعة ({ungroupedSessions.length})
          </button>
          {!ungroupedCollapsed && renderSessionList(ungroupedSessions)}
        </div>
      )}

      {/* If no groups, show all sessions flat */}
      {groups.length === 0 && renderSessionList(ungroupedSessions)}

      {/* Archived sessions */}
      {showArchived && archivedSessions.map(session => (
        <div key={session.id} className="page-frame p-3 flex items-center gap-3 opacity-60 group">
          <div className="w-9 h-9 rounded-xl bg-muted/50 flex items-center justify-center shrink-0">
            {isGhareebSession(session.type) 
              ? <BookOpen className="w-4 h-4 text-muted-foreground" />
              : <GraduationCap className="w-4 h-4 text-muted-foreground" />
            }
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-arabic font-semibold text-foreground break-words leading-6">{session.name}</p>
            <p className="text-[10px] font-arabic text-muted-foreground">
              ص {session.currentPage}{session.endPage && ` → ${session.endPage}`}
            </p>
          </div>
          <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
            <button
              onClick={() => unarchiveSession(session.id)}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted/60"
              title="استعادة"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => deleteSession(session.id)}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-muted-foreground hover:text-destructive hover:bg-destructive/10"
              title="حذف"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      ))}

      {/* Create dialog */}
      <Dialog open={showCreate} onOpenChange={setShowCreate}>
        <DialogContent className="max-w-sm" dir="rtl">
          <DialogHeader>
            <DialogTitle className="font-arabic text-center">جلسة جديدة</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label className="font-arabic text-xs">اسم الجلسة (العنوان الرئيسي)</Label>
              <Input
                value={newName}
                onChange={e => setNewName(e.target.value)}
                placeholder="مثال: مراجعة الجزء 30"
                className="font-arabic text-sm mt-1"
                dir="rtl"
              />
            </div>

            {groups.length > 0 && (
              <div>
                <Label className="font-arabic text-xs">المجموعة (اختياري)</Label>
                <Select value={newGroupId} onValueChange={setNewGroupId}>
                  <SelectTrigger className="mt-1 font-arabic text-sm">
                    <SelectValue placeholder="بدون مجموعة" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">بدون مجموعة</SelectItem>
                    {groups.map(g => (
                      <SelectItem key={g.id} value={g.id}>{g.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div>
              <Label className="font-arabic text-xs">النوع</Label>
              <div className="grid grid-cols-2 gap-2 mt-1">
                <button
                  onClick={() => setNewType('ghareeb')}
                  className={`p-3 rounded-lg border text-center transition-all ${
                    newType === 'ghareeb' ? 'border-primary bg-primary/10' : 'border-border hover:border-primary/30'
                  }`}
                >
                  <BookOpen className="w-5 h-5 mx-auto mb-1 text-primary" />
                  <span className="text-xs font-arabic">غريب</span>
                </button>
                <button
                  onClick={() => setNewType('tahfeez')}
                  className={`p-3 rounded-lg border text-center transition-all ${
                    newType === 'tahfeez' ? 'border-primary bg-primary/10' : 'border-border hover:border-primary/30'
                  }`}
                >
                  <GraduationCap className="w-5 h-5 mx-auto mb-1 text-primary" />
                  <span className="text-xs font-arabic">تحفيظ</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="font-arabic text-xs">من صفحة</Label>
                <Input
                  type="number"
                  min={1}
                  max={604}
                  value={newStartPage}
                  onChange={e => setNewStartPage(e.target.value)}
                  className="mt-1 text-center"
                />
              </div>
              <div>
                <Label className="font-arabic text-xs">إلى صفحة (اختياري)</Label>
                <Input
                  type="number"
                  min={1}
                  max={604}
                  value={newEndPage}
                  onChange={e => setNewEndPage(e.target.value)}
                  placeholder="604"
                  className="mt-1 text-center"
                />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button onClick={handleCreate} disabled={!newName.trim()} className="w-full font-arabic gap-2">
              <Plus className="w-4 h-4" />
              إنشاء الجلسة
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
