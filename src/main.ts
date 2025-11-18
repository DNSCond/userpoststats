import { type CommentSubmit, type PostSubmit, type PostUpdate, type CommentUpdate } from "@devvit/protos";
import { Devvit, type TriggerContext, type JobContext } from "@devvit/public-api";

Devvit.configure({ redditAPI: true });

Devvit.addSettings([
  {
    type: 'boolean',
    name: 'daily-modmail-enabled',
    label: 'Enable daily modmail notification',
    defaultValue: false,
  }
]);

Devvit.addTrigger({
  event: 'PostSubmit',
  onEvent: async function (event: { type: "PostSubmit"; } & PostSubmit, context) {
    event.post
    await handleContentEvent('on-post-subkit', event, context);
  },
});

Devvit.addTrigger({
  event: 'PostUpdate',
  onEvent: async function (event: { type: "PostUpdate"; } & PostUpdate, context: TriggerContext) {
    await handleContentEvent('on-post-edit', event, context);
  },
});

Devvit.addTrigger({
  event: 'CommentSubmit',
  onEvent: async function (event: { type: "CommentSubmit"; } & CommentSubmit, context) {
    await handleContentEvent('on-comment-subkit', event, context);
  },
});

Devvit.addTrigger({
  event: 'CommentUpdate',
  onEvent: async function (event: { type: "CommentUpdate"; } & CommentUpdate, context: TriggerContext) {
    await handleContentEvent('on-comment-edit', event, context);
  },
});

type EventMap = {
  "on-post-edit": { type: "PostUpdate" } & PostUpdate;
  "on-post-subkit": { type: "PostSubmit" } & PostSubmit;
  "on-comment-subkit": { type: "CommentSubmit" } & CommentSubmit;
  "on-comment-edit": { type: "CommentUpdate" } & CommentUpdate;
};

async function handleContentEvent<T extends keyof EventMap>(
  type: T, event: EventMap[T], context: TriggerContext) {
  const date = new Date(NaN); let id: string;
  switch (type) {
    case "on-post-edit":
    case "on-post-subkit": {
      if (event?.post === undefined) {
        console.error('post', 'is undefined');
        return
      }
      const post = event.post?.createdAt;
      date.setTime(post * 1000); id = event?.post.id;
    } break;
    case "on-comment-edit":
    case "on-comment-subkit": {
      const comment = (event as { type: "CommentSubmit" } & CommentSubmit | { type: "CommentUpdate" } & CommentUpdate)?.comment;
      if (comment === undefined) {
        console.error('comment', 'is undefined');
        return
      }
      const post = comment?.createdAt;
      date.setTime(post * 1000); id = comment.id;
    }
  }
  const score = +date;
  if (isNaN(score)) throw new RangeError(`invalid Date on (${id})`);
  const member = JSON.stringify({ date, id });
  context.redis.zAdd("all-time-top-posts", { member, score });
}

const daily_user_stats_update = 'daily_user_stats_update';
async function update(context: TriggerContext) {
  const hourTime = '4';
  {
    const oldJobId = await context.redis.get('jobId');
    if (oldJobId) await context.scheduler.cancelJob(oldJobId);
    const jobId = await context.scheduler.runJob({
      name: daily_user_stats_update,
      cron: `31 ${hourTime} * * *`,
      data: {},
    });
    await context.redis.set('jobId', jobId);
  }
}

Devvit.addSchedulerJob({ name: daily_user_stats_update, async onRun(_event, context) { await updateLog(context); }, });
Devvit.addTrigger({ event: 'AppInstall', async onEvent(_, context) { await update(context); }, });
Devvit.addTrigger({ event: 'AppUpgrade', async onEvent(_, context) { await update(context); }, });

async function updateLog(context: JobContext | TriggerContext) {

}

export default Devvit;
