import { useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useLanguage } from "@/contexts/LanguageContext";
import { whatsNew } from "@/data/whatsNew";

const STORAGE_KEY = "whatsNewSeen";
const latestId = whatsNew[0]?.id;

const readSeen = (): string | null => {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
};

export function WhatsNew() {
  const { language, t } = useLanguage();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [seen, setSeen] = useState(readSeen);
  const unread = latestId !== undefined && seen !== latestId;

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next && latestId) {
      try {
        localStorage.setItem(STORAGE_KEY, latestId);
      } catch {
        // private mode: marker just disappears for this session
      }
      setSeen(latestId);
    }
  };

  const formatDate = new Intl.DateTimeFormat(language, {
    dateStyle: "long",
    timeZone: "UTC",
  });

  return (
    <>
      <Button
        ref={triggerRef}
        variant="outline"
        size="icon"
        className="relative w-12 sm:w-auto sm:px-4"
        onClick={() => handleOpenChange(true)}
        aria-label={t("whatsNewTitle")}
      >
        <Sparkles />
        <span className="hidden sm:inline">{t("whatsNewTitle")}</span>
        {unread && (
          <span
            aria-hidden="true"
            className="absolute -right-1.5 -top-1.5 h-3.5 w-3.5 border-2 border-foreground bg-accent"
          />
        )}
      </Button>

      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent
          aria-describedby={undefined}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            triggerRef.current?.focus();
          }}
          className="flex max-h-[80vh] w-[calc(100%-2rem)] max-w-lg flex-col gap-0 rounded-none border-[3px] border-foreground bg-background p-0 shadow-[6px_6px_0_hsl(var(--foreground))] sm:rounded-none"
        >
          <DialogHeader className="border-b-[3px] border-foreground p-4 pr-12">
            <DialogTitle className="text-lg">
              {t("whatsNewTitle")}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-6 overflow-y-auto p-4">
            {whatsNew.map((entry) => (
              <section key={entry.id}>
                <time
                  dateTime={entry.date}
                  className="mb-2 inline-block border-2 border-foreground bg-primary px-2 py-0.5 text-xs font-bold uppercase text-primary-foreground"
                >
                  {formatDate.format(new Date(entry.date))}
                </time>
                <ul className="list-disc space-y-2 pl-5 text-sm">
                  {entry.items.map((key) => (
                    <li key={key}>{t(key)}</li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
