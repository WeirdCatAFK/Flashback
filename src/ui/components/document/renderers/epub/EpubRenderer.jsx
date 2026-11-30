import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { layoutViewport } from '../../../../utils/uiZoom';
import { useT } from '../../../../translations/index';
import { FONT_MIN, FONT_MAX, FONT_STEP } from './epubTheme.js';
import { imageActionPosition } from './geometry.js';
import useEpubBook from './useEpubBook';
import useEpubHighlights from './useEpubHighlights';
import './EpubRenderer.css';
import '../Renderer.css';

export default function EpubRenderer({
  path, saver, saveRef, highlightRef, onHighlightsChange, onSidecarRefresh, onSaveState, onExternalSelection, onHighlightPick, onImagePick, initialProgress, onProgress, progressRef, toolsTarget, head,
  renderMargin, marginShown,
}) {
  const { t } = useT();
  const hl = useEpubHighlights({ highlightRef });
  const book = useEpubBook({
    path, saver, saveRef, onHighlightsChange, onSidecarRefresh, onSaveState, onExternalSelection, initialProgress, onProgress, progressRef,
    highlightsRef: hl.highlightsRef, setAll: hl.setAll, onSelection: hl.onSelection, onMarkClicked: hl.onMarkClicked,
    hitHighlight: hl.hitAt, onHighlightPick, marginShown,
  });
  const onImagePickRef = useRef(onImagePick);
  onImagePickRef.current = onImagePick;

  const { attach } = hl;
  useEffect(() => { attach(book.renditionRef.current, book.ready); }, [attach, book.renditionRef, book.ready]);

  const { imageHit } = book;
  return (
    <div className="epub-renderer">
      {toolsTarget && createPortal(
        <span className="epub-tools">
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => book.changeFont(-FONT_STEP)} disabled={book.fontPct <= FONT_MIN} title={t('Smaller text')}>A−</button>
          <span className="epub-font-label">{book.fontPct}%</span>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => book.changeFont(FONT_STEP)} disabled={book.fontPct >= FONT_MAX} title={t('Larger text')}>A+</button>
        </span>,
        toolsTarget,
      )}
      {head && createPortal(head, book.headHost)}
      {renderMargin && book.container.current && createPortal(
        renderMargin({ scrollerRef: book.container, measure: hl.measureMargin, relayoutKey: `${book.fontPct}:${marginShown}` }),
        book.marginHost,
      )}

      <div className="epub-viewport-wrap">
        <div ref={book.viewportRef} className="epub-viewport" />
        {book.loading && <div className="renderer-loading epub-overlay">{t('Loading EPUB…')}</div>}
        {book.error && <div className="renderer-error epub-overlay">{t('Could not load EPUB: {error}', { error: book.error })}</div>}
        {imageHit && (
          <button
            type="button"
            className="btn btn--primary btn--sm epub-image-action"
            style={imageActionPosition(imageHit.rect, layoutViewport().height)}
            onClick={() => {
              onImagePickRef.current?.({ href: imageHit.href, name: imageHit.name, alt: imageHit.alt });
              book.dismissImage();
            }}
          >
            {t('Make a card from this image')}
          </button>
        )}
      </div>
    </div>
  );
}
