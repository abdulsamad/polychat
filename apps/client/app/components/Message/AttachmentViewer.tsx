import type { ImageAttachment } from 'utils';

import { attachmentToViewerImage } from '@/utils/chat-images';
import ImageEditorDialog from '@/components/Message/ImageEditorDialog';

interface AttachmentViewerProps {
  /** The picture to show; none keeps the viewer closed. */
  attachment?: ImageAttachment;
  /** With the edits and export a picture in a chat has, for one that a model or code made. */
  canEdit?: boolean;
  onClose: () => void;
}

/** One picture full screen, such as one to look at before it is sent. */
const AttachmentViewer = ({ attachment, canEdit = false, onClose }: AttachmentViewerProps) => (
  <ImageEditorDialog
    images={attachment ? [attachmentToViewerImage(attachment)] : []}
    index={0}
    open={Boolean(attachment)}
    // One not sent yet is only looked at: no edits, crop or export.
    viewOnly={!canEdit}
    onOpenChange={(open) => {
      if (!open) onClose();
    }}
  />
);

export default AttachmentViewer;
