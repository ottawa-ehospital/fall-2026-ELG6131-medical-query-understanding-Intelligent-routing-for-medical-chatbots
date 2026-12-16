import React from "react";
import { useVoiceDictation } from "../hooks/useVoiceDictation";

export default function MicButton({
  onResult,
  onUnsupported,
  scope,
  className = "mic-btn",
  style,
  title = "Speak to fill this field",
}) {
  const { listening, isSupported, start } = useVoiceDictation(scope);

  const handleClick = () => {
    if (!isSupported) {
      onUnsupported?.();
      return;
    }
    start(onResult);
  };

  return (
    <button
      type="button"
      className={className + (listening ? " mic-btn-active" : "")}
      style={style}
      onClick={handleClick}
      disabled={listening}
      title={title}
    >
      {listening ? "\u{1F534}" : "\u{1F399}\u{FE0F}"}
    </button>
  );
}
