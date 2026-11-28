export function writeStdout(text: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const failed = (error: Error) => reject(error);
    process.stdout.once("error", failed);
    process.stdout.write(text, (error) => {
      if (error) reject(error);
      else {
        process.stdout.off("error", failed);
        resolve();
      }
    });
  });
}

export async function writeHookOutput(output: string): Promise<string> {
  await writeStdout(output);
  return "";
}
