import * as React from "react"
import * as CollapsiblePrimitive from "@radix-ui/react-collapsible"

const Collapsible = CollapsiblePrimitive.Root

const CollapsibleTrigger = CollapsiblePrimitive.CollapsibleTrigger

// `className` styles the inner div: padding on the animated one would keep it from closing fully.
const CollapsibleContent = ({
  className,
  children,
  ...props
}: React.ComponentProps<typeof CollapsiblePrimitive.CollapsibleContent>) => (
  <CollapsiblePrimitive.CollapsibleContent {...props} className="collapse-content">
    <div className={className}>{children}</div>
  </CollapsiblePrimitive.CollapsibleContent>
)

export { Collapsible, CollapsibleTrigger, CollapsibleContent }
