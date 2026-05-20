/**
 * useNamespaceColors - 네임스페이스 색상 + 풍선도움말 정보 캐시 hook.
 *
 * v3.26.0_hotfix_002:
 *   - DB의 mdd_namespace_colors 를 한 번 로드 후 캐시
 *   - suffix -> { label, color_hex, description } 매핑
 *   - 풍선도움말 표시용
 */
import { useEffect, useState } from "react";
import api from "../../api/client";


export interface NamespaceInfo {
  id: number;
  suffix: string;
  label: string;
  tier: number;
  color_ramp: string;
  color_hex: string;
  description: string | null;
  is_active: boolean;
}


// 모듈 레벨 캐시 (한 번 로드 후 모든 컴포넌트가 공유)
let _cachedMap: Record<string, NamespaceInfo> | null = null;
let _cachePromise: Promise<Record<string, NamespaceInfo>> | null = null;


async function loadNamespaceColors(): Promise<Record<string, NamespaceInfo>> {
  if (_cachedMap) return _cachedMap;
  if (_cachePromise) return _cachePromise;

  _cachePromise = (async () => {
    try {
      const r = await api.get("/mdd/namespace-colors");
      const items: NamespaceInfo[] = r.data?.items || [];
      const map: Record<string, NamespaceInfo> = {};
      items.forEach(i => { map[i.suffix] = i; });
      _cachedMap = map;
      return map;
    } catch (e) {
      // 실패 시 빈 매핑 (fallback)
      _cachedMap = {};
      return {};
    } finally {
      _cachePromise = null;
    }
  })();
  return _cachePromise;
}


export function useNamespaceColors() {
  const [map, setMap] = useState<Record<string, NamespaceInfo>>(_cachedMap || {});
  const [loading, setLoading] = useState(!_cachedMap);

  useEffect(() => {
    if (_cachedMap) {
      setMap(_cachedMap);
      setLoading(false);
      return;
    }
    loadNamespaceColors().then(m => {
      setMap(m);
      setLoading(false);
    });
  }, []);

  function getInfo(suffix: string): NamespaceInfo | null {
    return map[suffix] || null;
  }

  function getTooltip(suffix: string): string {
    const info = map[suffix];
    if (!info) return suffix ? `${suffix} (정의 없음)` : "";
    return info.description || `${info.suffix} - ${info.label}`;
  }

  function refresh() {
    _cachedMap = null;
    setLoading(true);
    loadNamespaceColors().then(m => {
      setMap(m);
      setLoading(false);
    });
  }

  return { map, loading, getInfo, getTooltip, refresh };
}
