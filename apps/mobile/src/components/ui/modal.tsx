import { useEffect } from "react";
import { Modal as NativeModal, type ModalProps } from "react-native";

let visibleSheets = 0;

/** Whether a sheet is open, so nothing else opens by itself over what the person is doing. */
export const isAnotherSheetOpen = () => visibleSheets > 0;

/** React Native's `Modal`, counted while it is visible. */
export function Modal(props: ModalProps) {
  const visible = props.visible !== false;
  useEffect(() => {
    if (!visible) return;
    visibleSheets++;
    return () => { visibleSheets--; };
  }, [visible]);
  return <NativeModal {...props} />;
}
