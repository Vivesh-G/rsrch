import { useRef, useState } from 'react';
import type React from 'react';

function hasFiles(e: React.DragEvent): boolean {
  const types = e.dataTransfer?.types;
  if (!types) return false;
  return Array.from(types).includes('Files');
}

export function useFileDrop(onFiles: (files: File[]) => void) {
  const [dragActive, setDragActive] = useState(false);
  const dragDepthRef = useRef(0);

  const handleDrag = (e: React.DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();

    if (e.type === 'dragenter') {
      dragDepthRef.current += 1;
      setDragActive(true);
    } else if (e.type === 'dragover') {
      setDragActive(true);
    } else if (e.type === 'dragleave') {
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      const related = e.relatedTarget as Node | null;
      if (dragDepthRef.current === 0 || (related && !e.currentTarget.contains(related))) {
        dragDepthRef.current = 0;
        setDragActive(false);
      }
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setDragActive(false);
    const files = Array.from(e.dataTransfer?.files || []);
    if (files.length > 0) {
      onFiles(files);
    }
  };

  return { dragActive, handleDrag, handleDrop };
}
