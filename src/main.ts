import { type CommentSubmit, type PostSubmit, type PostUpdate, type CommentUpdate } from "@devvit/protos";
import { Devvit, type TriggerContext, type JobContext } from "@devvit/public-api";
import { Datetime_global } from "datetime_global/Datetime_global.js";
import * as chrono from 'chrono-node';

Devvit.configure({ redditAPI: true });
Devvit.addSettings([
  {
    type: 'string',
    name: 'Timezone',
    label: 'Timezone?', defaultValue: "UTC",
    helpText: 'specify 1 iana timezone, some examples (Europe/Berlin, Asia/Tokyo, America/New_York)',
    onValidate({ value }) {
      try {
        new Datetime_global(Date.now(), value);
      } catch (e) {
        return String(e);
      }
    },
  },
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
}; const mainName = "all-time-top-posts";

async function handleContentEvent<T extends keyof EventMap>(
  invokeType: T, event: EventMap[T], context: TriggerContext) {
  const date = new Date(NaN); let id: string, type: 'post' | 'comment';
  switch (invokeType) {
    case "on-post-edit":
    case "on-post-subkit": {
      type = 'post';
      if (event?.post === undefined) {
        console.error('post', 'is undefined');
        return
      }
      const post = event.post?.createdAt;
      date.setTime(post * 1000); id = event?.post.id;
    } break;
    case "on-comment-edit":
    case "on-comment-subkit": {
      type = 'comment';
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
  const member = JSON.stringify({ date, id, type });
  context.redis.zAdd(mainName, { member, score });
}

const removed = 'auto-remove',
  daily_user_stats_update = 'daily_user_stats_update';
async function update(context: TriggerContext) {
  {
    const oldJobId = await context.redis.get('jobId');
    if (oldJobId) await context.scheduler.cancelJob(oldJobId);
    const jobId = await context.scheduler.runJob({
      name: daily_user_stats_update,
      cron: `1 0 * * 1`,// every monday
      data: {},
    });
    await context.redis.set('jobId', jobId);
  }
  ;
  {
    const oldJobId = await context.redis.get(`jobId-${removed}`);
    if (oldJobId) await context.scheduler.cancelJob(oldJobId);
    const jobId = await context.scheduler.runJob({
      name: `jobId-${removed}`,
      cron: `31 ${4} * * *`,
      data: {},
    });
    await context.redis.set(`jobId-${removed}`, jobId);
  }
}

const page = 'userpoststats';
Devvit.addSchedulerJob({ name: daily_user_stats_update, async onRun(_event, context) { await updateLog(context); }, });
Devvit.addTrigger({
  event: 'AppInstall', async onEvent(_, context) {
    await update(context);
    await context.redis.set(`installation-date`, (new Date).toISOString());
  },
});
Devvit.addTrigger({
  event: 'AppUpgrade', async onEvent(_, context) {
    await update(context);
    await context.redis.set(`last-modified`, (new Date).toISOString());
  },
});

Devvit.addMenuItem({
  label: 'Update User Stats Now',
  location: 'subreddit',
  forUserType: 'moderator',
  async onPress(_, v) {
    const { subredditName } = v;
    if (subredditName === undefined) throw new Error('subredditName is undefined');
    await updateLog(v); v.ui.showToast('Done!');
    v.ui.navigateTo(`https://old.reddit.com/r/${subredditName}/wiki/${page}/`);
  }
});

Devvit.addMenuItem({
  label: 'Request Custom Time Range',
  location: 'subreddit',
  forUserType: 'moderator',
  async onPress(_, context) {
    const { subredditName } = context;
    if (subredditName === undefined) {
      context.ui.showToast('subredditName is undefined');
      return;
    }
    context.ui.showForm(requestCustomTimeRange);
  }
});

const requestCustomTimeRange = Devvit.createForm({
  fields: [
    {
      type: 'string',
      name: 'start',
      label: 'the start of the time range',
    },
    {
      type: 'string',
      name: 'end',
      label: 'the end of the time range',
    },
  ],
  title: 'Request Custom Time Range',
  description: 'Request Custom Time Range',
  acceptLabel: 'Load', cancelLabel: 'Cancel',
}, async ({ values }, context) => {
  const { subredditName } = context;
  if (subredditName === undefined) {
    context.ui.showToast('subredditName is undefined');
    return;
  }
  chrono.parseDate(values.start,)
});

async function updateLog(context: JobContext | TriggerContext) {
  const subredditName = context.subredditName;
  if (subredditName === undefined) throw new Error('subredditName is undefined');
  const timezone: string = await context.settings.get('Timezone') ?? 'UTC';
  const now = new Date, yes = new Date(now), format = 'M, D Y-m-d \\TH:i:s (e)';
  now.setUTCHours(0, 0, 0, 0); yes.setUTCHours(-24 * 7, 0, 0, 0);
  const sortedSet = (await context.redis.zRange(mainName, yes.getTime(), now.getTime()));

  const postsPerWeekDay = Array(7).fill(0) as number[];
  const commentsPerWeekDay = Array(7).fill(0) as number[];
  const bothPerWeekDay = Array(7).fill(0) as number[];
  let postsTotal = 0, commentsTotal = 0, total = 0;
  for (const { member, score } of sortedSet) {
    const postedAt = new Date(score), parsedJSON = JSON.parse(member) as
      { id: string, type: 'post' | 'comment' }, itemType = parsedJSON.type;
    bothPerWeekDay[postedAt.getDay()]++; total++;
    if (itemType === 'comment') {
      commentsPerWeekDay[postedAt.getDay()]++;
      commentsTotal++;
    } else if (itemType === 'post') {
      postsPerWeekDay[postedAt.getDay()]++;
      postsTotal++;
    }
  }
  const startTime = new Datetime_global(yes, timezone), endTime = new Datetime_global(now, timezone);

  const lastModified = (new Datetime_global(await getLastModified(context), timezone)).format(format),
    installationDate = (new Datetime_global(await getInstallationDate(context), timezone)).format(format);
  const reason = `stats from ${startTime.format(format)} to ${endTime.format(format)}`;
  let content = `# userposts stats\n\nthe app was last Updated on ${lastModified}, and installed on ${installationDate}`;
  content += ` (posts and comments before the installation date arent considered)\n\nthese are the ${reason}`;
  content += `, in that timeframe users made ${sortedSet.length} posts and comments.\n\n## per type\n\n`;

  for (const element of [{ type: 'contributions', list: bothPerWeekDay, total },
  { type: 'posts', list: postsPerWeekDay, total: postsTotal },
  { type: 'comments', list: commentsPerWeekDay, total: commentsTotal }]) {
    content += `### ${element.type}\n\nusers also made ${element.total} ${element.type},\n\n`;
    element.list.forEach((value, index) => {
      content += `${Datetime_global.daynamesFull[index]} ${percentEqualsMD(value, sortedSet.length)}  \n`;
    }); content += '\n';
  } content += '## credits\n\nBot created by u/antboiy <[Send feedback](https://www.reddit.com/message/compose/?to=antboiy&subject=About+u%2fuserpoststats)>';

  await context.reddit.updateWikiPage({ subredditName, page, content, reason, })
}

function percentEqualsMD(score: number, maxScore: number): string {
  const percent = Math.floor((score / maxScore) * 100);
  if (maxScore === 0) {
    return '`0%; [' + '-'.repeat(10) + ']`';
  } else if (Number.isNaN(percent)) {
    return '`NaN%; [' + '~'.repeat(10) + ']`';
  } else if (percent < 0) {
    return '`0%; [' + '-'.repeat(10) + ']`';
  } else if (percent > 100) {
    return '`100%; [' + '#'.repeat(10) + ']`';
  } const m10 = Math.floor(percent / 10);
  return `\`${percent}%; [` + '#'.repeat(m10) + '-'.repeat(10 - m10) + ']`';
}

// function asSeconds(date: Date | string | number): number {return (new Date(date)).setMilliseconds(0) / 1000;}

export default Devvit;

async function getLastModified({ redis }: JobContext | TriggerContext): Promise<Date> {
  return new Date((await redis.get('last-modified')) ?? Date.now());
}

async function getInstallationDate({ redis }: JobContext | TriggerContext): Promise<Date> {
  // return new Date((await redis.get('installation-date')) ?? Date.now());
  const now = (new Date), redisFetched = await redis.get('installation-date');
  if (redisFetched === undefined) {
    await redis.set(`installation-date`, now.toISOString());
    return now;
  } return new Date(redisFetched);
}
