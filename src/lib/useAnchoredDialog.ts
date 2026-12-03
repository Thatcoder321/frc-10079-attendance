import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';

interface UseAnchoredDialogOptions {
  popoverWidth: number;
  popoverMaxHeight: number;
  align?: 'left' | 'right';
  onOpen?: () => void;
}

/**
 * Manages a top-layer <dialog> anchored near a trigger button on desktop (>= 640px)
 * and centered on mobile, including Safari backdrop-click handling.
 */
export function useAnchoredDialog({
  popoverWidth,
  popoverMaxHeight,
  align = 'left',
  onOpen,
}: UseAnchoredDialogOptions) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;

  const [isOpen, setIsOpen] = useState(false);
  const [anchorPos, setAnchorPos] = useState<{ top: number; left: number } | null>(null);

  const computeAnchorPosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger || window.innerWidth < 640) {
      setAnchorPos(null);
      return;
    }

    const rect = trigger.getBoundingClientRect();
    const margin = 12;
    const rawLeft = align === 'right' ? rect.right - popoverWidth : rect.left;
    const left = Math.max(
      margin,
      Math.min(rawLeft, window.innerWidth - popoverWidth - margin)
    );

    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    let top: number;
    if (spaceBelow >= popoverMaxHeight || spaceBelow >= spaceAbove) {
      top = Math.min(rect.bottom + 8, window.innerHeight - popoverMaxHeight - margin);
    } else {
      top = Math.max(margin, rect.top - popoverMaxHeight - 8);
    }
    top = Math.max(margin, top);

    setAnchorPos({ top, left });
  }, [align, popoverMaxHeight, popoverWidth]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen) {
      onOpenRef.current?.();
      computeAnchorPosition();
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [computeAnchorPosition, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onResize = () => computeAnchorPosition();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [computeAnchorPosition, isOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      setIsOpen(false);
    };

    // Safari backdrop-click fallback
    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) dialog.close();
    };

    dialog.addEventListener('close', handleClose);
    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('close', handleClose);
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  const anchorStyle: CSSProperties | undefined = anchorPos
    ? {
        margin: 0,
        top: `${anchorPos.top}px`,
        left: `${anchorPos.left}px`,
        bottom: 'auto',
        right: 'auto',
      }
    : undefined;

  return {
    triggerRef,
    dialogRef,
    isOpen,
    openDialog: () => setIsOpen(true),
    closeDialog: () => dialogRef.current?.close(),
    anchorStyle,
  };
}
