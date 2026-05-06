/**
 * useFileDrop - 파일 드래그앤드롭 공통 훅.
 *
 * 사용:
 *   const { isDragging, dropProps } = useFileDrop({
 *     accept: [".xlsx", ".xls"],   // 옵션
 *     onFile: (file) => setFile(file),
 *   });
 *   <div {...dropProps} style={{ border: isDragging ? "2px dashed brand" : "..." }}>
 *
 * 기능:
 *   - dragEnter/over/leave/drop 이벤트 처리
 *   - 다중 dragEnter 카운트 (자식 요소 진입 시 깜빡임 방지)
 *   - 확장자 필터 (옵션, 클라이언트 1차 검증)
 *   - 단일 파일 또는 다중 파일 모드
 *   - 브라우저 디폴트 다운로드/오픈 동작 차단
 */
import { useCallback, useRef, useState } from "react";
import type { DragEvent } from "react";

interface UseFileDropOptions {
  accept?: string[];     // [".xlsx", ".log"] 같은 확장자 배열 (옵션)
  onFile?: (file: File) => void;
  onFiles?: (files: File[]) => void;  // 다중 파일
  multiple?: boolean;
}

export function useFileDrop({ accept, onFile, onFiles, multiple = false }: UseFileDropOptions) {
  const [isDragging, setIsDragging] = useState(false);
  // dragEnter는 자식 요소로 들어가도 또 발생하므로 카운터로 관리 (깜빡임 방지)
  const dragDepth = useRef(0);

  const acceptCheck = useCallback((file: File) => {
    if (!accept || accept.length === 0) return true;
    const lower = file.name.toLowerCase();
    return accept.some(ext => lower.endsWith(ext.toLowerCase()));
  }, [accept]);

  const onDragEnter = useCallback((e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepth.current += 1;
    if (dragDepth.current === 1) setIsDragging(true);
  }, []);

  const onDragLeave = useCallback((e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepth.current -= 1;
    if (dragDepth.current <= 0) {
      dragDepth.current = 0;
      setIsDragging(false);
    }
  }, []);

  const onDragOver = useCallback((e: DragEvent<HTMLElement>) => {
    // ★ 핵심: dragOver를 막아야 drop 이벤트가 발생함
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = "copy";
    }
  }, []);

  const onDrop = useCallback((e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepth.current = 0;
    setIsDragging(false);

    const files = Array.from(e.dataTransfer?.files || []);
    if (files.length === 0) return;

    const valid = files.filter(acceptCheck);
    if (valid.length === 0) return;  // 모두 거부

    if (multiple) {
      onFiles?.(valid);
    } else {
      onFile?.(valid[0]);
    }
  }, [acceptCheck, onFile, onFiles, multiple]);

  return {
    isDragging,
    dropProps: { onDragEnter, onDragLeave, onDragOver, onDrop },
  };
}
