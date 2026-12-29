import { Image } from "react-native";
import { File, Paths } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { randomUUID } from "expo-crypto";

export async function copyImage(uri: string, chat = false) {
  const size = await Image.getSize(uri);
  const context = ImageManipulator.manipulate(uri);
  if (Math.max(size.width, size.height) > 2400) context.resize(size.width > size.height ? { width: 2400 } : { height: 2400 });
  const image = await context.renderAsync();
  const jpg = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.88 });
  const photo = (chat ? "chat-" : "scratch-") + randomUUID() + ".jpg";
  new File(jpg.uri).move(new File(chat ? Paths.cache : Paths.document, photo));
  return photo;
}
