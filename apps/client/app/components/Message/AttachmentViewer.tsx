import type { ImageAttachment } from 'utils';

import { attachmentToViewerImage } from '@/utils/chat-images';
import ImageEditorDialog from '@/components/Message/ImageEditorDialog';

interface AttachmentViewerProps {
  /** The picture to show; none keeps the viewer closed. */
  attachment?: ImageAttachment;
  onClose: () => void;
}

/** One attached picture full screen, to look at before it is sent. */
const AttachmentViewer = ({ attachment, onClose }: AttachmentViewerProps) => (
  <ImageEditorDialog
    images={attachment ? [attachmentToViewerImage(attachment)] : []}
    index={0}
    open={Boolean(attachment)}
    // Not sent yet, so it is only looked at: no edits, crop or export.
    viewOnly
    onOpenChange={(open) => {
      if (!open) onClose();
    }}
  />
);

export default AttachmentViewer;
