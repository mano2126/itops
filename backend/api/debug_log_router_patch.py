# ============================================================
# v3.24.5a PATCH - /operations 응답 슬림화 + lazy detail 라우트
# ============================================================
# 적용 대상: backend/api/debug_log_router.py
#   1) 모듈 상단의 _CACHE_VERSION 수정
#   2) get_operations 함수 전체 교체 (마커 "@router.get(\"/{file_id}/operations\")")
#   3) get_operation_detail 함수 신규 추가 (get_operations 바로 다음)
#   4) marker-search 라우트의 콘솔 로그 강화 (선택, 마지막 섹션)
#
# 진단 (실측):
#   - file_id=4: ops=7483, params_in=251531, params_out=28359, json=7446, multidata=5634
#   - 응답 56.49MB (params 31.84MB / json 4.61MB / multidata 2.77MB / 나머지 ~17MB)
#   - 사용자는 한 번에 op 1개만 보는데 56MB 통째로 받음 → 트리 클릭 답답
#
# 변경:
#   /operations              : 트리 + 메타 + 카운트만 (목표 < 5MB)
#   /operations/{seq}/detail : op 1개의 params/json/multidata + sql_text 풀 (수십 KB)
#
# 캐시:
#   _CACHE_VERSION "3.18" -> "3.24.5"  → 기존 phase3_cache 자동 무효화
#   detail은 캐시 없음 (op 단위 즉석 계산, 가벼움)
# ============================================================


# -----------------------------------------------------------
# [STEP 1] 모듈 상단 _CACHE_VERSION 변경
# -----------------------------------------------------------
# 기존:  _CACHE_VERSION = "3.18"
# 변경:  _CACHE_VERSION = "3.24.5"
# (apply_v3_24_5a.ps1 스크립트가 자동 처리)


# -----------------------------------------------------------
# [STEP 2] get_operations 함수 전체 교체
# 시작 마커: @router.get("/{file_id}/operations")
# 종료 마커: @router.get("/{file_id}/mindmap")
# -----------------------------------------------------------

@router.get("/{file_id}/operations")
def get_operations(
    file_id: int,
    nocache: bool = Query(False, description="캐시 무시하고 재계산"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """비즈니스 오퍼레이션 트리 + 카운트만 반환 (lazy detail).
    
    v3.24.5 - 응답 슬림화:
      - params_in/params_out/json_values/multidata 본문 제거 → *_count만
      - related_queries의 sql_text 제거 → sql_preview만 (full은 detail 라우트)
      - 응답 크기 56MB → ~5MB 목표
      - op 1개의 무거운 데이터는 /operations/{seq}/detail 에서 lazy fetch
    
    v3.24.4 - MemoryError fix:
      - parameters 88만 건 yield_per 스트림
      - queries 7천 건 raw select
    """
    file_obj = _check_file_access(file_id, current_user, db)
    
    # 캐시 hit 시 즉시 반환
    if not nocache and file_obj.phase3_cache and file_obj.cache_version == _CACHE_VERSION:
        try:
            import json as _json
            print(f"[/operations] file={file_id} CACHE HIT (slim v3.24.5)")
            return _json.loads(file_obj.phase3_cache)
        except Exception as e:
            print(f"[/operations] cache load 실패, 재계산: {e}")
    
    import json as _json
    import time as _time
    from sqlalchemy import select
    _t0 = _time.time()
    
    def _mem_mb():
        try:
            import psutil, os as _os
            return psutil.Process(_os.getpid()).memory_info().rss / 1024 / 1024
        except Exception:
            return None
    
    _m_start = _mem_mb()
    
    # 1) ops 조회
    _t = _time.time()
    ops = db.query(DebugLogOperation).filter(
        DebugLogOperation.file_id == file_id
    ).order_by(DebugLogOperation.seq).all()
    _t_ops = (_time.time() - _t) * 1000
    
    # 2) queries 조회 (raw select - sql_text 제외! 슬림 응답에서는 안 씀)
    # detail 라우트에서 별도 fetch
    _t = _time.time()
    q_rows = db.execute(
        select(
            DebugLogQuery.id, DebugLogQuery.seq, DebugLogQuery.operation,
            DebugLogQuery.primary_table, DebugLogQuery.statement_id,
            DebugLogQuery.sql_preview,  # ← sql_text 빼고 sql_preview만
            DebugLogQuery.laptime_ms, DebugLogQuery.timestamp,
        ).where(DebugLogQuery.file_id == file_id)
    ).all()
    
    queries = [{
        "id": r.id, "seq": r.seq, "operation": r.operation,
        "primary_table": r.primary_table, "statement_id": r.statement_id,
        "sql_preview": r.sql_preview,
        "laptime_ms": r.laptime_ms, "timestamp": r.timestamp,
    } for r in q_rows]
    query_map = {q["seq"]: q for q in queries}
    _t_queries = (_time.time() - _t) * 1000
    
    # 3) 메타 룩업
    _t = _time.time()
    table_names = set()
    for q in queries:
        if q["primary_table"]: table_names.add(q["primary_table"])
        stmt_tbl = _extract_table_from_statement_id(q["statement_id"])
        if stmt_tbl: table_names.add(stmt_tbl)
    meta_map = _build_meta_map(db, table_names)
    _t_meta = (_time.time() - _t) * 1000
    
    # 4) related_queries 라이트 빌더 (sql_text 빼고 sql_preview만)
    def _query_brief_light(q):
        meta = None
        if q["primary_table"] and q["primary_table"].upper() in meta_map:
            meta = meta_map[q["primary_table"].upper()]
        else:
            stmt_tbl = _extract_table_from_statement_id(q["statement_id"])
            if stmt_tbl and stmt_tbl.upper() in meta_map:
                meta = meta_map[stmt_tbl.upper()]
        method = q["statement_id"].split("/")[-1] if q["statement_id"] else None
        return {
            "id": q["id"], "seq": q["seq"],
            "operation": q["operation"],
            "primary_table": q["primary_table"],
            "statement_id": q["statement_id"],
            "statement_method": method,
            "statement_action_ko": _method_to_korean(method) if method else None,
            "sql_preview": q["sql_preview"],
            # sql_text 빼버림 - detail에서만 제공
            "laptime_ms": q["laptime_ms"],
            "timestamp": q["timestamp"],
            "meta": meta,
        }
    
    # 5) sweep-line으로 카운트만 집계 (페이로드 본문 저장 안 함)
    ops_with_lines = [o for o in ops if o.start_line and o.end_line]
    ops_by_start = sorted(ops_with_lines, key=lambda x: x.start_line)
    ops_by_end = sorted(ops_with_lines, key=lambda x: x.end_line)
    
    # v3.24.5 - 페이로드 본문 X, 카운트만
    op_counts: dict = {o.seq: {
        "params_in_count": 0, "params_out_count": 0,
        "json_count": 0, "multidata_count": 0,
        # 중복 제거용 (응답엔 안 들어감)
        "_seen_in": set(), "_seen_out": set(),
    } for o in ops}
    
    n_ops = len(ops_by_start)
    active_ops: dict = {}
    start_idx = 0
    end_idx = 0
    
    _t_setup = (_time.time() - _t0) * 1000
    
    # parameters 스트림 (v3.24.4 yield_per 그대로)
    _t_loop_start = _time.time()
    
    param_stream = db.execute(
        select(
            DebugLogParameter.line_no,
            DebugLogParameter.section,
            DebugLogParameter.name,
            DebugLogParameter.value,
        )
        .where(DebugLogParameter.file_id == file_id)
        .where(DebugLogParameter.line_no.isnot(None))
        .order_by(DebugLogParameter.line_no)
        .execution_options(yield_per=5000)
    )
    
    param_count = 0
    for row in param_stream:
        line_no, section, name, value = row
        param_count += 1
        line = line_no
        
        while start_idx < n_ops and ops_by_start[start_idx].start_line <= line:
            o = ops_by_start[start_idx]
            active_ops[o.seq] = o
            start_idx += 1
        while end_idx < n_ops and ops_by_end[end_idx].end_line < line:
            o = ops_by_end[end_idx]
            active_ops.pop(o.seq, None)
            end_idx += 1
        
        if not active_ops: continue
        
        owner = max(active_ops.values(), key=lambda x: (x.depth or 0))
        owner_seq = owner.seq
        section_u = (section or "").upper()
        slot = op_counts[owner_seq]
        
        if section_u == "JSON":
            slot["json_count"] += 1
            continue
        
        if section_u == "MULTIDATA":
            slot["multidata_count"] += 1
            continue
        
        # IN/OUT 분류 + 중복 제거 (count 만)
        target_seen = "_seen_out"
        target_count_key = "params_out_count"
        if section_u == "LDATA_IN" or "REQ" in section_u or "INPUT" in section_u:
            target_seen = "_seen_in"
            target_count_key = "params_in_count"
        elif section_u == "LDATA_OUT" or "RES" in section_u or "RESULT" in section_u:
            target_seen = "_seen_out"
            target_count_key = "params_out_count"
        
        key = (name, value)
        seen_set = slot[target_seen]
        if key in seen_set:
            continue  # 중복은 카운트도 증가 안 함 (실제 표시될 unique 카운트)
        seen_set.add(key)
        slot[target_count_key] += 1
    
    _t_loop = (_time.time() - _t_loop_start) * 1000
    
    # _seen_* 는 응답에서 제거 (메모리만 잠시 사용)
    for seq in op_counts:
        op_counts[seq].pop("_seen_in", None)
        op_counts[seq].pop("_seen_out", None)
    
    # 6) 결과 조립 (슬림 - 페이로드 본문 없음)
    result = []
    for o in ops:
        related_seqs = []
        if o.related_query_ids:
            try: related_seqs = _json.loads(o.related_query_ids)
            except: pass
        related_queries = [_query_brief_light(query_map[s]) for s in related_seqs if s in query_map]
        
        counts = op_counts.get(o.seq, {
            "params_in_count": 0, "params_out_count": 0,
            "json_count": 0, "multidata_count": 0,
        })
        
        result.append({
            "id": o.id, "seq": o.seq,
            "depth": o.depth, "parent_seq": o.parent_seq,
            "model_root": o.model_root, "logical_path": o.logical_path,
            "domain": o.domain, "category": o.category, "subcategory": o.subcategory,
            "component": o.component, "operation_name": o.operation_name,
            "java_class": o.java_class, "java_method": o.java_method, "java_dto": o.java_dto,
            "start_timestamp": o.start_timestamp, "end_timestamp": o.end_timestamp,
            "start_line": o.start_line, "end_line": o.end_line,
            "duration_ms": o.duration_ms,
            "result_status": o.result_status, "result_label": o.result_label,
            "guid": o.guid,
            "related_queries": related_queries,
            # v3.24.5 - 페이로드는 카운트만 (본문은 detail 라우트)
            "params_in_count": counts["params_in_count"],
            "params_out_count": counts["params_out_count"],
            "json_count": counts["json_count"],
            "multidata_count": counts["multidata_count"],
            # 옛 키는 빈 배열로 유지 (구버전 프론트 호환 안전망 - 옵션)
            # "params_in": [], "params_out": [], "json_values": [], "multidata": [],
        })
    
    # 7) 인사이트 (그대로 - related_queries에서 sql_text 빠진 것 외 동일)
    from collections import Counter as _Counter
    
    sorted_by_dur = sorted(
        [r for r in result if r.get("duration_ms")],
        key=lambda x: -(x.get("duration_ms") or 0)
    )[:10]
    hotspots = [{
        "seq": r["seq"], "operation_name": r["operation_name"],
        "domain": r["domain"], "duration_ms": r["duration_ms"],
        "depth": r["depth"], "sql_count": len(r["related_queries"]),
    } for r in sorted_by_dur]
    
    op_calls = _Counter()
    for r in result:
        key = (r.get("operation_name"), r.get("java_method"))
        if key[0]: op_calls[key] += 1
    n_plus_1 = [{
        "operation_name": k[0], "java_method": k[1], "count": v,
    } for k, v in op_calls.most_common(10) if v >= 2]
    
    domain_dist = _Counter(r.get("domain") for r in result if r.get("domain"))
    domain_stats = [{"domain": d, "count": c, "total_ms": sum(r.get("duration_ms") or 0
                     for r in result if r.get("domain") == d)}
                    for d, c in domain_dist.most_common()]
    
    depth_dist = _Counter(r["depth"] for r in result)
    depth_stats = [{"depth": d, "count": c} for d, c in sorted(depth_dist.items())]
    
    failures = [{
        "seq": r["seq"], "operation_name": r["operation_name"],
        "domain": r["domain"], "result_label": r["result_label"],
        "duration_ms": r["duration_ms"],
    } for r in result if r.get("result_status") == "false"]
    
    sql_table_calls = _Counter()
    sql_table_time = {}
    for r in result:
        for q in r["related_queries"]:
            tbl = q.get("primary_table") or "(?)"
            sql_table_calls[tbl] += 1
            sql_table_time[tbl] = sql_table_time.get(tbl, 0) + (q.get("laptime_ms") or 0)
    sql_hotspots = [{
        "table": t, "count": c, "total_ms": sql_table_time.get(t, 0)
    } for t, c in sql_table_calls.most_common(10)]
    
    total_dur = sum(r.get("duration_ms") or 0 for r in result if r.get("depth") == 0)
    total_sql = sum(len(r["related_queries"]) for r in result)
    max_depth = max((r["depth"] for r in result), default=0)
    
    call_graph = {}
    op_by_seq = {r["seq"]: r for r in result}
    for r in result:
        name = r["operation_name"]
        if not name: continue
        if name not in call_graph:
            call_graph[name] = {
                "name": name, "callers": _Counter(), "callees": _Counter(),
                "total_calls": 0, "total_ms": 0,
            }
        call_graph[name]["total_calls"] += 1
        call_graph[name]["total_ms"] += (r.get("duration_ms") or 0)
        if r["parent_seq"] and r["parent_seq"] in op_by_seq:
            parent_name = op_by_seq[r["parent_seq"]]["operation_name"]
            if parent_name:
                call_graph[name]["callers"][parent_name] += 1
                if parent_name in call_graph:
                    call_graph[parent_name]["callees"][name] += 1
    
    call_graph_list = [{
        "name": cg["name"],
        "total_calls": cg["total_calls"], "total_ms": cg["total_ms"],
        "callers": [{"name": k, "count": v} for k, v in cg["callers"].most_common(5)],
        "callees": [{"name": k, "count": v} for k, v in cg["callees"].most_common(5)],
    } for cg in call_graph.values()]
    call_graph_list.sort(key=lambda x: -x["total_calls"])
    
    # 진단 로그 (응답 크기 측정 추가)
    _t_total = (_time.time() - _t0) * 1000
    _m_end = _mem_mb()
    
    response = {
        "operations": result,
        "insights": {
            "summary": {
                "total_operations": len(result),
                "total_duration_ms": total_dur,
                "total_sql_calls": total_sql,
                "max_depth": max_depth,
                "failure_count": len(failures),
            },
            "hotspots": hotspots,
            "n_plus_1": n_plus_1,
            "domain_stats": domain_stats,
            "depth_stats": depth_stats,
            "failures": failures,
            "sql_hotspots": sql_hotspots,
            "call_graph": call_graph_list[:20],
        },
    }
    
    # 응답 크기 측정 (진단용)
    response_json = _json.dumps(response, ensure_ascii=False, default=str)
    response_mb = len(response_json.encode('utf-8')) / 1024 / 1024
    
    mem_str = ""
    if _m_start is not None:
        mem_str = f" | mem={_m_start:.0f}->{_m_end:.0f}MB"
    
    print(f"[/operations] file={file_id} ops={len(ops)} queries={len(queries)} params={param_count} | "
          f"ops={_t_ops:.0f}ms queries={_t_queries:.0f}ms meta={_t_meta:.0f}ms "
          f"setup={_t_setup:.0f}ms loop={_t_loop:.0f}ms total={_t_total:.0f}ms"
          f"{mem_str} | resp={response_mb:.2f}MB (slim v3.24.5)")
    
    # 캐시 저장
    try:
        from datetime import datetime as _dt
        file_obj.phase3_cache = response_json
        file_obj.cache_version = _CACHE_VERSION
        file_obj.cache_built_at = _dt.now()
        db.commit()
        print(f"[/operations] file={file_id} CACHED (v{_CACHE_VERSION})")
    except Exception as e:
        db.rollback()
        print(f"[/operations] cache 저장 실패: {e}")
    
    return response


@router.get("/{file_id}/operations/{seq}/detail")
def get_operation_detail(
    file_id: int,
    seq: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    op 1개의 무거운 페이로드만 반환 (lazy fetch).
    
    v3.24.5 신규 - /operations 응답 슬림화에 따른 detail 분리.
    프론트에서 노드 클릭 시 호출. op 1개 분량이라 매번 즉석 계산해도 가벼움.
    
    응답:
      {
        "params_in":  [{name, value, name_kr, value_kr, line_no, section}, ...],
        "params_out": [...],
        "json_values": [{line_no, json_text}, ...],
        "multidata":  [{line_no, label, status, columns, columns_kr, rows, ...}, ...],
        "related_queries_full": [{...with sql_text...}, ...],
      }
    """
    file_obj = _check_file_access(file_id, current_user, db)
    
    import json as _json
    import time as _time
    from sqlalchemy import select
    _t0 = _time.time()
    
    # 1) 대상 op 조회
    target_op = db.query(DebugLogOperation).filter(
        DebugLogOperation.file_id == file_id,
        DebugLogOperation.seq == seq,
    ).first()
    
    if not target_op:
        raise HTTPException(status_code=404, detail=f"operation seq={seq} not found")
    
    if not target_op.start_line or not target_op.end_line:
        # 라인 범위가 없으면 빈 detail 반환
        return {
            "seq": seq,
            "params_in": [], "params_out": [],
            "json_values": [], "multidata": [],
            "related_queries_full": [],
        }
    
    # 2) 동일 file의 모든 ops를 가져와서 sweep-line으로 owner 판정
    # (target_op만 보면 자손 ops가 더 깊은 owner라는 걸 못 알아냄)
    all_ops = db.query(DebugLogOperation).filter(
        DebugLogOperation.file_id == file_id
    ).order_by(DebugLogOperation.seq).all()
    
    ops_with_lines = [o for o in all_ops if o.start_line and o.end_line]
    
    # target의 line 범위 안에 있는 parameters만 가져옴 (전체 88만건이 아닌 수십~수천건)
    _t = _time.time()
    param_rows = db.execute(
        select(
            DebugLogParameter.line_no,
            DebugLogParameter.section,
            DebugLogParameter.name,
            DebugLogParameter.value,
        )
        .where(DebugLogParameter.file_id == file_id)
        .where(DebugLogParameter.line_no.isnot(None))
        .where(DebugLogParameter.line_no >= target_op.start_line)
        .where(DebugLogParameter.line_no <= target_op.end_line)
        .order_by(DebugLogParameter.line_no)
    ).all()
    _t_params = (_time.time() - _t) * 1000
    
    # 3) sweep-line으로 owner 판정 (target_op 안에 있는 라인이라도 자손 op가 더 깊은 owner면 자손 거)
    # target_op.line 범위 안의 ops만 활성 후보로 추리기
    candidate_ops = [
        o for o in ops_with_lines
        if (o.start_line >= target_op.start_line or o.end_line >= target_op.start_line)
        and (o.start_line <= target_op.end_line)
    ]
    cand_by_start = sorted(candidate_ops, key=lambda x: x.start_line)
    cand_by_end = sorted(candidate_ops, key=lambda x: x.end_line)
    
    # 사전 캐시
    term_dict, code_dict, _ = _dict_cache.get(db)
    
    def _normalize_var(name: str) -> str:
        return re.sub(r'_[vn]\d+$', '', (name or '').lower())
    
    def _snake_to_camel(s: str) -> str:
        s = re.sub(r'_[vn]\d+$', '', s)
        parts = s.split("_")
        if len(parts) <= 1: return s
        return parts[0] + "".join(p.capitalize() for p in parts[1:])
    
    def _camel_to_snake(s: str) -> str:
        return re.sub(r'(?<!^)(?=[A-Z])', '_', s).lower()
    
    _name_kr_memo: dict = {}
    def _name_kr(name):
        if name is None: return None
        if name in _name_kr_memo: return _name_kr_memo[name]
        ln = (name or "").lower()
        norm = _normalize_var(name)
        candidates = [ln, norm, _snake_to_camel(norm).lower(), _camel_to_snake(norm)]
        seen = set()
        result = None
        for cand in candidates:
            if not cand or cand in seen: continue
            seen.add(cand)
            for cat in ("TERM", "WORD"):
                if (cat, cand) in term_dict:
                    result = term_dict[(cat, cand)]
                    break
            if result: break
        _name_kr_memo[name] = result
        return result
    
    _value_kr_memo: dict = {}
    def _value_kr(name, value):
        if not value: return None
        key = (name, value)
        if key in _value_kr_memo: return _value_kr_memo[key]
        v = value.strip()
        norm = _normalize_var(name)
        result = None
        for cand in [norm, _snake_to_camel(norm).lower(), _camel_to_snake(norm)]:
            r = code_dict.get((cand, v))
            if r:
                result = r
                break
        _value_kr_memo[key] = result
        return result
    
    # 4) sweep-line - target seq의 페이로드만 모음
    active_ops: dict = {}
    start_idx = 0
    end_idx = 0
    n_cand = len(cand_by_start)
    
    payload_in = []
    payload_out = []
    json_vals = []
    multidata = []
    seen_in = set()
    seen_out = set()
    
    for row in param_rows:
        line_no, section, name, value = row
        line = line_no
        
        while start_idx < n_cand and cand_by_start[start_idx].start_line <= line:
            o = cand_by_start[start_idx]
            active_ops[o.seq] = o
            start_idx += 1
        while end_idx < n_cand and cand_by_end[end_idx].end_line < line:
            o = cand_by_end[end_idx]
            active_ops.pop(o.seq, None)
            end_idx += 1
        
        if not active_ops: continue
        
        owner = max(active_ops.values(), key=lambda x: (x.depth or 0))
        # target seq가 owner인 라인만 수집
        if owner.seq != seq:
            continue
        
        section_u = (section or "").upper()
        
        if section_u == "JSON":
            json_vals.append({"line_no": line_no, "json_text": value})
            continue
        
        if section_u == "MULTIDATA":
            try:
                md = _json.loads(value or "{}")
                cols = md.get("columns") or []
                cols_kr = [_name_kr(c) for c in cols]
                multidata.append({
                    "line_no": line_no,
                    "label": md.get("label") or name,
                    "status": md.get("status"),
                    "columns": cols, "columns_kr": cols_kr,
                    "rows": md.get("rows") or [],
                    "truncated": md.get("truncated", False),
                    "total_rows": md.get("total_rows", len(md.get("rows") or [])),
                })
            except Exception:
                pass
            continue
        
        target_list = payload_out
        seen_set = seen_out
        if section_u == "LDATA_IN" or "REQ" in section_u or "INPUT" in section_u:
            target_list = payload_in
            seen_set = seen_in
        elif section_u == "LDATA_OUT" or "RES" in section_u or "RESULT" in section_u:
            target_list = payload_out
            seen_set = seen_out
        
        key = (name, value)
        if key in seen_set: continue
        seen_set.add(key)
        target_list.append({
            "name": name, "value": value,
            "name_kr": _name_kr(name),
            "value_kr": _value_kr(name, value),
            "line_no": line_no, "section": section,
        })
    
    # 5) related_queries 풀 (sql_text 포함) - target_op의 related_query_ids만
    related_queries_full = []
    if target_op.related_query_ids:
        try:
            related_seqs = _json.loads(target_op.related_query_ids)
        except:
            related_seqs = []
        if related_seqs:
            q_rows = db.execute(
                select(
                    DebugLogQuery.id, DebugLogQuery.seq, DebugLogQuery.operation,
                    DebugLogQuery.primary_table, DebugLogQuery.statement_id,
                    DebugLogQuery.sql_preview, DebugLogQuery.sql_text,
                    DebugLogQuery.laptime_ms, DebugLogQuery.timestamp,
                ).where(DebugLogQuery.file_id == file_id)
                 .where(DebugLogQuery.seq.in_(related_seqs))
            ).all()
            
            # 메타 룩업
            tbls = set()
            for r in q_rows:
                if r.primary_table: tbls.add(r.primary_table)
                stmt_tbl = _extract_table_from_statement_id(r.statement_id)
                if stmt_tbl: tbls.add(stmt_tbl)
            meta_map_d = _build_meta_map(db, tbls)
            
            for r in q_rows:
                meta = None
                if r.primary_table and r.primary_table.upper() in meta_map_d:
                    meta = meta_map_d[r.primary_table.upper()]
                else:
                    stmt_tbl = _extract_table_from_statement_id(r.statement_id)
                    if stmt_tbl and stmt_tbl.upper() in meta_map_d:
                        meta = meta_map_d[stmt_tbl.upper()]
                method = r.statement_id.split("/")[-1] if r.statement_id else None
                related_queries_full.append({
                    "id": r.id, "seq": r.seq,
                    "operation": r.operation,
                    "primary_table": r.primary_table,
                    "statement_id": r.statement_id,
                    "statement_method": method,
                    "statement_action_ko": _method_to_korean(method) if method else None,
                    "sql_preview": r.sql_preview,
                    "sql_text": r.sql_text,  # ★ detail에서만 풀 SQL 제공
                    "laptime_ms": r.laptime_ms,
                    "timestamp": r.timestamp,
                    "meta": meta,
                })
    
    _t_total = (_time.time() - _t0) * 1000
    print(f"[/operations/{seq}/detail] file={file_id} params={len(param_rows)} "
          f"in={len(payload_in)} out={len(payload_out)} json={len(json_vals)} "
          f"multidata={len(multidata)} sql={len(related_queries_full)} | "
          f"params={_t_params:.0f}ms total={_t_total:.0f}ms")
    
    return {
        "seq": seq,
        "params_in": payload_in,
        "params_out": payload_out,
        "json_values": json_vals,
        "multidata": multidata,
        "related_queries_full": related_queries_full,
    }
