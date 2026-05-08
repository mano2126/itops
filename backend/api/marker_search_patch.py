# ============================================================
# v3.24.5c PATCH - 마커 검색 본질 fix
# ============================================================
# 적용: backend/api/debug_log_router.py 의 search_markers 함수 교체
#
# 진단 (실측):
#   - 로그 파일 grep: ### 1454건, @@@@ 20건
#   - DB 검색: 모든 테이블 0건 (parameters/events/queries/errors)
#   - 본질: DEVON 파서가 평문 마커 라인을 DB에 저장 안 함 → DB LIKE는 영원히 0건
#
# 변경:
#   - DB 4-table LIKE 쿼리 → 원본 파일 즉석 grep
#   - 파서의 _read_text 패턴 재사용 (gz/zip 자동 처리, 인코딩 자동 감지)
#   - sweep-line으로 line_no → owner op 매핑 (기존 알고리즘 유지)
#   - 응답 구조 동일 (프론트 변경 불필요)
#
# 안전장치:
#   - 매칭 1000개 상한 (그 이상은 사람이 못 봄)
#   - 파일 미존재 시 graceful 에러 (502가 아닌 200 + 빈 결과)
#   - 진단 로그: [/marker-search] file=N q=... lines=총 matches=M | XXms
# ============================================================


@router.get("/{file_id}/marker-search")
def search_markers(
    file_id: int,
    q: str = Query(..., description="검색어 (####, @@@@ 등 디버그 마커)"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    원본 로그 파일에서 마커 즉석 검색.
    
    v3.24.5c - 본질 fix:
      - 디버그 마커는 DEVON 파서가 인식 못 해서 DB에 저장되지 않음
      - 따라서 DB LIKE 검색 대신 원본 파일을 즉석 해제 + grep
      - .gz / .zip 자동 처리 (파서의 _read_text 패턴 재사용)
    
    응답 구조:
      {
        "query": "####",
        "total_matches": N,
        "groups": [
          {"seq": M, "operation_name": "...", "java_class": "...",
           "domain": "...", "depth": D, "match_count": K,
           "matches": [{"line_no": L, "snippet": "...", "kind": "raw"}]}
        ]
      }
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
    # 1) 원본 파일을 즉석 해제 + 한 줄씩 grep
    # ============================================================
    # 파서의 _read_text 패턴 재사용 (gz/zip 자동 처리)
    MAX_MATCHES = 1000
    MAX_SNIPPET = 200
    
    matches: list = []  # [(line_no, snippet)]
    total_lines = 0
    
    try:
        # 압축 형식 감지 (파서와 동일한 로직)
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
        
        # 압축 해제 + 텍스트로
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
                # 파서와 동일: .log 우선, .txt, 그 외 가장 큰 파일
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
        
        # BOM 제거
        if raw.startswith(b'\xef\xbb\xbf'):
            raw = raw[3:]
        
        # 인코딩 자동 감지 (파서와 동일)
        text = None
        for enc in ("utf-8", "cp949", "euc-kr"):
            try:
                text = raw.decode(enc)
                break
            except UnicodeDecodeError:
                continue
        if text is None:
            text = raw.decode("utf-8", errors="replace")
        
        # CRLF/LF 정규화
        text = text.replace('\r\n', '\n').replace('\r', '\n')
        
        # 라인별 grep
        for line_no, line in enumerate(text.split('\n'), start=1):
            total_lines += 1
            if q_str in line:
                snippet = line.strip()[:MAX_SNIPPET]
                matches.append((line_no, snippet))
                if len(matches) >= MAX_MATCHES:
                    break
    except Exception as e:
        _t_total = (_time.time() - _t0) * 1000
        print(f"[/marker-search] file={file_id} q='{q_str}' FAILED: {type(e).__name__}: {e} | {_t_total:.0f}ms")
        return {
            "query": q_str,
            "total_matches": 0,
            "groups": [],
            "error": f"파일 읽기 실패: {type(e).__name__}",
        }
    
    _t_grep = (_time.time() - _t0) * 1000
    
    # ============================================================
    # 2) 매칭 0건이면 즉시 반환
    # ============================================================
    if not matches:
        print(f"[/marker-search] file={file_id} q='{q_str}' lines={total_lines} matches=0 | {_t_grep:.0f}ms")
        return {"query": q_str, "total_matches": 0, "groups": []}
    
    # ============================================================
    # 3) sweep-line으로 line_no → owner op 매핑
    # (기존 알고리즘 유지 - operations.start_line ~ end_line 안에 들어가는 line은 가장 깊은 owner의 것)
    # ============================================================
    ops = db.query(DebugLogOperation).filter(
        DebugLogOperation.file_id == file_id,
        DebugLogOperation.start_line.isnot(None),
        DebugLogOperation.end_line.isnot(None),
    ).order_by(DebugLogOperation.seq).all()
    
    # owner_seq → 매칭 라인 누적
    owner_matches: dict = {}  # {seq: [(line_no, snippet), ...]}
    orphan_matches: list = []  # 어떤 op에도 안 들어가는 매칭
    
    if ops:
        ops_by_start = sorted(ops, key=lambda x: x.start_line)
        ops_by_end = sorted(ops, key=lambda x: x.end_line)
        
        # 매칭은 line_no 순서이므로 sweep-line 효율적
        # (이미 line_no 오름차순)
        active_ops: dict = {}
        start_idx = 0
        end_idx = 0
        n_ops = len(ops_by_start)
        
        for line_no, snippet in matches:
            # 활성 op 갱신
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
            
            # 가장 깊은 owner 선택
            owner = max(active_ops.values(), key=lambda x: (x.depth or 0))
            owner_matches.setdefault(owner.seq, []).append((line_no, snippet))
    else:
        # operations 없으면 모두 orphan
        orphan_matches = list(matches)
    
    # ============================================================
    # 4) 응답 조립 - groups 형태
    # ============================================================
    op_by_seq = {o.seq: o for o in ops}
    groups = []
    
    # match_count 내림차순으로 정렬 (많이 매칭된 컴포넌트 먼저)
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
                for ln, sn in op_matches[:30]  # op당 매칭 30개까지만 (UI에서 펼침 가능)
            ],
        })
    
    # orphan이 있으면 special group으로 추가 (op 외 매칭)
    if orphan_matches:
        groups.append({
            "seq": -1,  # 특수 seq - 프론트에서 jumpToOp 호출 시 무시되도록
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
    print(f"[/marker-search] file={file_id} q='{q_str}' lines={total_lines} matches={len(matches)} "
          f"groups={len(groups)} owner_groups={len(owner_matches)} orphans={len(orphan_matches)} | "
          f"grep={_t_grep:.0f}ms total={_t_total:.0f}ms")
    
    return {
        "query": q_str,
        "total_matches": len(matches),
        "groups": groups,
    }
