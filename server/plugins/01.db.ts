import { AppDataSource, initDataSource } from "#server/utils/database";
import { Invoice } from "#server/entities/invoice.entity";

// Boots the TypeORM DataSource before any API route runs. The `01.` prefix
// orders this ahead of other plugins (Nitro runs plugins in filename order).
//
// The local deployment's database is a SEPARATE host container
// (invoicer-pg-test) that Docker may start AFTER this app — a hard await
// here would leave the app boot-crashed or degraded until a manual restart.
// Retry with backoff instead: the app comes healthy the moment the database
// answers, whatever the start order.
export default defineNitroPlugin(async () => {
  const deadline = Date.now() + 5 * 60_000;
  for (let attempt = 1; ; attempt++) {
    try {
      await initDataSource();
      // Recognition ran in this process; a file still mid-recognition was
      // cut off by the restart and nothing will ever finish it. Mark it so it
      // stops waiting forever (and stops blocking the campaign's proposal).
      try {
        await AppDataSource.getRepository(Invoice)
          .createQueryBuilder()
          .update()
          .set({
            status: "error",
            reason: "Interrupted by a restart — upload the file again",
            error: "interrupted",
            processedAt: new Date(),
          })
          .where("status IN ('pending', 'processing')")
          .execute();
      } catch (e) {
        console.error("[db] could not reset interrupted files:", e);
      }
      return;
    } catch (e) {
      if (Date.now() > deadline) {
        console.error("[db] unreachable after 5 min of retries, giving up");
        throw e;
      }
      console.warn(
        `[db] init attempt ${attempt} failed (${e instanceof Error ? e.message : e}); retrying in 3s`,
      );
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
});
