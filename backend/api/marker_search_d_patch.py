# ============================================================
# v3.24.5d PATCH - 마커 검색 디스크 캐시
# ============================================================
# 적용: backend/api/debug_log_router.py 의 search_markers 함수 교체
#       (v3.24.5c 함수 위에 덮어씀)
#
# 진단 (본부장님 환경):
#   - 8GB RAM (메모리 캐시 위험)
#   - 240MB 압축 로그 → 디코드 시 600MB~1GB 메모리 필요
#   - v3.24.5c는 매 검색마다 압축 해제 + 디코드 (1~5초)
#
# 변경 (RAM 안 먹는 디스크 캐시):
#   - 첫 검색: 압축 해제 + 디코드 → D:\project\itops\backend\data\marker_cache\{file_id}.txt
#   - 두 번째부터: 디스크에서 한 줄씩 스트림 grep (메모리 안 올림)
#   - 원본 mtime > 캐시 mtime이면 자동 갱신 (재업로드 대응)
#
# 캐시 위치: backend/data/marker_cache/{file_id}.txt (UTF-8, LF)
# 캐시 정리: 이번엔 자동 정리 안 함 (디스크 점유 추후 모니터)
# ============================================================


@router.get("/{file_id}/marker-search")
def search_markers(
    file_id: int,
    q: str = Query(..., description="검색어 (####, @@@@ 등 디버그 마커)"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    원본 로그 파일에서 마커 즉석 검색 (디스크 캐시).
    
    v3.24.5d - RAM 절약 + 빠른 재검색:
      - 첫 검색: 압축 해제 + 디코드 → 캐시 파일로 저장
      - 두 번째부터: 캐시 파일에서 한 줄씩 스트림 grep
      - 메모리에 240MB 텍스트 안 올림 (8GB RAM 환경 안전)
    
    응답 구조: v3.24.5c와 동일
    """
    file_obj = _check_file_access(file_id, current_user, db)
    
    import time as _time
    import os as _os
    _t0 = _time.time()
    
    # 입력 검증
    q_str = (q or "").strip()
    if len(q_str) < 2:
        return {"query": q_str, "total_matches": 0, "groups": []}
    
    # 파일 경로 확인
    file_path = file_obj.file_path
    if not file_path or not _os.path.exists(file_path):
        print(f"[/marker-search] file={file_id} q='{q_str}' FAILED: 원본 파일 없음 path={file_path}")
        return {
            "query": q_str,
            "total_matches": 0,
            "groups": [],
            "error": "원본 로그 파일이 서버에 없습니다. 재업로드가 필요할 수 있습니다.",
        }
    
    # ============================================================
    # 1) 캐시 파일 보장 (없거나 오래되면 빌드)
    # ============================================================
    MAX_MATCHES = 1000
    MAX_SNIPPET = 200
    
    # 캐시 디렉토리 - file_path 기준 상대경로
    # file_path 예: D:\project\itops\backend\data\debug_logs\xxx.log.zip
    # cache_dir:    D:\project\itops\backend\data\marker_cache
    file_dir = _os.path.dirname(file_path)
    cache_dir = _os.path.join(_os.path.dirname(file_dir), "marker_cache")
    cache_path = _os.path.join(cache_dir, f"{file_id}.txt")
    
    cache_built = False
    cache_build_ms = 0
    
    try:
        # 캐시 유효성 검사
        cache_valid = False
        if _os.path.exists(cache_path):
            try:
                src_mtime = _os.path.getmtime(file_path)
                cache_mtime = _os.path.getmtime(cache_path)
                if cache_mtime >= src_mtime:
                    cache_valid = True
            except Exception:
                cache_valid = False
        
        # 캐시 빌드 (cache miss 또는 stale)
        if not cache_valid:
            _t_build = _time.time()
            _os.makedirs(cache_dir, exist_ok=True)
            
            # 압축 형식 감지 (파서와 동일)
            fname_lower = file_path.lower()
            is_gz = fname_lower.endswith(".gz")
            is_zip = fname_lower.endswith(".zip")
            
            if not (is_gz or is_zip):
                try:
                    with open(file_path, 'rb') as _f:
                        magic = _f.read(4)
                    if magic[:2] == b'\x1f\x8b':
                        is_gz = True
                    elif magic[:4] == b'PK\x03\x04':
                        is_zip = True
                except Exception:
                    pass
            
            # 압축 해제 → 메모리에 raw bytes
            if is_gz:
                import gzip as _gzip
                with _gzip.open(file_path, 'rb') as f:
                    raw = f.read()
            elif is_zip:
                import zipfile as _zip
                with _zip.ZipFile(file_path, 'r') as zf:
                    infos = [i for i in zf.infolist() if not i.is_dir()]
                    if not infos:
                        raise ValueError("ZIP 파일이 비어있습니다")
                    log_files = [i for i in infos if i.filename.lower().endswith('.log')]
                    txt_files = [i for i in infos if i.filename.lower().endswith('.txt')]
                    if log_files:
                        target_info = max(log_files, key=lambda i: i.file_size)
                    elif txt_files:
                        target_info = max(txt_files, key=lambda i: i.file_size)
                    else:
                        target_info = max(infos, key=lambda i: i.file_size)
                    with zf.open(target_info.filename) as f:
                        raw = f.read()
            else:
                with open(file_path, 'rb') as f:
                    raw = f.read()
            
            # BOM 제거 + 인코딩 자동 감지
            if raw.startswith(b'\xef\xbb\xbf'):
                raw = raw[3:]
            
            text = None
            for enc in ("utf-8", "cp949", "euc-kr"):
                try:
                    text = raw.decode(enc)
                    break
                except UnicodeDecodeError:
                    continue
            if text is None:
                text = raw.decode("utf-8", errors="replace")
            
            # 줄바꿈 정규화 (LF만 사용)
            text = text.replace('\r\n', '\n').replace('\r', '\n')
            
            # 디스크에 캐시 저장 (UTF-8, LF, BOM 없음)
            cache_path_tmp = cache_path + ".tmp"
            with open(cache_path_tmp, 'w', encoding='utf-8', newline='\n') as f:
                f.write(text)
            # atomic rename (있으면 덮어씀)
            if _os.path.exists(cache_path):
                _os.remove(cache_path)
            _os.rename(cache_path_tmp, cache_path)
            
            del raw, text  # 메모리 즉시 해제
            cache_built = True
            cache_build_ms = (_time.time() - _t_build) * 1000
    except Exception as e:
        _t_total = (_time.time() - _t0) * 1000
        print(f"[/marker-search] file={file_id} q='{q_str}' CACHE_BUILD_FAILED: {type(e).__name__}: {e} | {_t_total:.0f}ms")
        return {
            "query": q_str,
            "total_matches": 0,
            "groups": [],
            "error": f"캐시 빌드 실패: {type(e).__name__}",
        }
    
    # ============================================================
    # 2) 캐시 파일 스트림 grep (메모리 안 올림)
    # ============================================================
    _t_grep_start = _time.time()
    matches: list = []
    total_lines = 0
    
    try:
        with open(cache_path, 'r', encoding='utf-8') as f:
            for line_no, line in enumerate(f, start=1):
                total_lines += 1
                if q_str in line:
                    snippet = line.rstrip('\n').strip()[:MAX_SNIPPET]
                    matches.append((line_no, snippet))
                    if len(matches) >= MAX_MATCHES:
                        break
    except Exception as e:
        _t_total = (_time.time() - _t0) * 1000
        print(f"[/marker-search] file={file_id} q='{q_str}' GREP_FAILED: {type(e).__name__}: {e} | {_t_total:.0f}ms")
        return {
            "query": q_str,
            "total_matches": 0,
            "groups": [],
            "error": f"캐시 grep 실패: {type(e).__name__}",
        }
    
    _t_grep = (_time.time() - _t_grep_start) * 1000
    
    # ============================================================
    # 3) 매칭 0건이면 즉시 반환
    # ============================================================
    if not matches:
        _t_total = (_time.time() - _t0) * 1000
        cache_str = f" cache_built={cache_build_ms:.0f}ms" if cache_built else " cache=hit"
        print(f"[/marker-search] file={file_id} q='{q_str}' lines={total_lines} matches=0{cache_str} | grep={_t_grep:.0f}ms total={_t_total:.0f}ms")
        return {"query": q_str, "total_matches": 0, "groups": []}
    
    # ============================================================
    # 4) sweep-line으로 line_no → owner op 매핑 (기존 알고리즘)
    # ============================================================
    ops = db.query(DebugLogOperation).filter(
        DebugLogOperation.file_id == file_id,
        DebugLogOperation.start_line.isnot(None),
        DebugLogOperation.end_line.isnot(None),
    ).order_by(DebugLogOperation.seq).all()
    
    owner_matches: dict = {}
    orphan_matches: list = []
    
    if ops:
        ops_by_start = sorted(ops, key=lambda x: x.start_line)
        ops_by_end = sorted(ops, key=lambda x: x.end_line)
        
        active_ops: dict = {}
        start_idx = 0
        end_idx = 0
        n_ops = len(ops_by_start)
        
        for line_no, snippet in matches:
            while start_idx < n_ops and ops_by_start[start_idx].start_line <= line_no:
                o = ops_by_start[start_idx]
                active_ops[o.seq] = o
                start_idx += 1
            while end_idx < n_ops and ops_by_end[end_idx].end_line < line_no:
                o = ops_by_end[end_idx]
                active_ops.pop(o.seq, None)
                end_idx += 1
            
            if not active_ops:
                orphan_matches.append((line_no, snippet))
                continue
            
            owner = max(active_ops.values(), key=lambda x: (x.depth or 0))
            owner_matches.setdefault(owner.seq, []).append((line_no, snippet))
    else:
        orphan_matches = list(matches)
    
    # ============================================================
    # 5) 응답 조립
    # ============================================================
    op_by_seq = {o.seq: o for o in ops}
    groups = []
    
    sorted_seqs = sorted(owner_matches.keys(), key=lambda s: -len(owner_matches[s]))
    for seq in sorted_seqs:
        op = op_by_seq.get(seq)
        if not op:
            continue
        op_matches = owner_matches[seq]
        groups.append({
            "seq": op.seq,
            "operation_name": op.operation_name,
            "java_class": op.java_class,
            "domain": op.domain,
            "depth": op.depth,
            "match_count": len(op_matches),
            "matches": [
                {"line_no": ln, "snippet": sn, "kind": "raw"}
                for ln, sn in op_matches[:30]
            ],
        })
    
    if orphan_matches:
        groups.append({
            "seq": -1,
            "operation_name": "(파일 직접 매칭 - op 외)",
            "java_class": None,
            "domain": None,
            "depth": 0,
            "match_count": len(orphan_matches),
            "matches": [
                {"line_no": ln, "snippet": sn, "kind": "raw"}
                for ln, sn in orphan_matches[:30]
            ],
        })
    
    _t_total = (_time.time() - _t0) * 1000
    cache_str = f" cache_built={cache_build_ms:.0f}ms" if cache_built else " cache=hit"
    print(f"[/marker-search] file={file_id} q='{q_str}' lines={total_lines} matches={len(matches)} "
          f"groups={len(groups)} owner={len(owner_matches)} orphans={len(orphan_matches)}{cache_str} | "
          f"grep={_t_grep:.0f}ms total={_t_total:.0f}ms")
    
    return {
        "query": q_str,
        "total_matches": len(matches),
        "groups": groups,
    }
