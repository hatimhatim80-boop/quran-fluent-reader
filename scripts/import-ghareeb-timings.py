#!/usr/bin/env python3
"""Import word timings from Collin Fair's quran-align (CC BY 4.0).
Only timing data are redistributed, not the EveryAyah audio files.
Never interpolate missing word timestamps. Keep the original ranges.
"""
import json, io, zipfile, tarfile, pathlib, urllib.request, hashlib
RELEASE = "release-2016-11-24"
URL = "https://api.github.com/repos/cpfair/quran-align/releases/tags/" + RELEASE
NAMES = ["Husary_64kbps", "Alafasy_128kbps", "Minshawy_Murattal_128kbps"]
ROOT = pathlib.Path("public/data/ghareeb-word-timings")
ROOT.mkdir(parents=True, exist_ok=True)
def download(url):
    req = urllib.request.Request(url, headers={"User-Agent":"Quran-Fluent-Reader-Timings/1"})
    with urllib.request.urlopen(req, timeout=120) as r: return r.read()
release=json.loads(download(URL))
print("Release assets:", [(a["name"],a["size"]) for a in release["assets"]])
archive=None
for asset in release["assets"]:
    name=asset["name"].lower()
    if name.endswith(".zip") or name.endswith(".tar.gz") or name.endswith(".tgz"):
        blob=download(asset["browser_download_url"])
        if name.endswith(".zip"):
            z=zipfile.ZipFile(io.BytesIO(blob)); members=z.namelist(); read=z.read
        else:
            z=tarfile.open(fileobj=io.BytesIO(blob)); members=[m.name for m in z.getmembers() if m.isfile()]; read=lambda n:z.extractfile(n).read()
        if all(any(pathlib.PurePosixPath(m).name == rec+".json" for m in members) for rec in NAMES):
            archive=asset; archive_sha=hashlib.sha256(blob).hexdigest()
            break
assert archive is not None, "Word timing archive with requested reciters not found"
print("Source",archive["name"],archive_sha)
index={"source":"Collin Fair — quran-align, release 2016-11-24","license":"CC BY 4.0","license_url":"https://creativecommons.org/licenses/by/4.0/","source_url":"https://github.com/cpfair/quran-align/releases/tag/release-2016-11-24","archive_sha256":archive_sha,"reciters":{}}
for rec in NAMES:
    member=next(m for m in members if pathlib.PurePosixPath(m).name == rec+".json")
    entries=json.loads(read(member))
    if isinstance(entries,dict): entries=entries.get("data",entries.get("ayat",entries.get("verses",[])))
    assert isinstance(entries,list), (rec,type(entries))
    data={}
    for entry in entries:
        try: surah, ayah=int(entry["surah"]),int(entry["ayah"])
        except (ValueError,KeyError,TypeError): continue
        if not (1 <= surah <= 114 and ayah >= 1): continue
        segments=[]
        for row in entry.get("segments",[]):
            if not isinstance(row,(list,tuple)) or len(row)!=4 or not all(isinstance(x,(int,float)) for x in row): continue
            start,end,ms1,ms2=map(int,row)
            if start>=0 and end>start and ms1>=0 and ms2>ms1:
                segments.append([start,end,ms1,ms2])
        # Preserve actual timing/order (including repeats), do not create missing data.
        if segments:
            data[f"{surah}:{ayah}"]=sorted(segments,key=lambda x:(x[2],x[3]))
    assert len(data)>=5500, (rec,len(data))
    assert "1:1" in data and "2:255" in data and "114:6" in data
    dest=ROOT/(rec+".json")
    dest.write_text(json.dumps(data,ensure_ascii=False,separators=(",",":")),encoding="utf-8")
    print(rec,"verses with timings",len(data),"bytes",dest.stat().st_size,"Fatiha first sample",data["1:1"][:4])
    index["reciters"][rec]={"verses_with_timings":len(data),"data_sha256":hashlib.sha256(dest.read_bytes()).hexdigest()}
(ROOT/"index.json").write_text(json.dumps(index,ensure_ascii=False,indent=2),encoding="utf-8")
