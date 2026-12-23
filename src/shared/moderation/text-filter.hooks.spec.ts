// nanoid is ESM-only; AuthService imports it for unrelated features.
jest.mock('nanoid', () => ({ nanoid: () => 'id', customAlphabet: () => () => 'id' }));

import { AuthService } from 'src/modules/auth/auth.service';
import { NestBlogService } from 'src/modules/blog/blog.service';
import { ChatService } from 'src/modules/chat/chat.service';
import { DiscoveryReviewsService } from 'src/modules/discovery/services/discovery-reviews.service';
import { InterestsService } from 'src/modules/interests/interests.service';
import { MatchFixedService } from 'src/modules/match-fixed/match-fixed.service';
import { ProfilesService } from 'src/modules/profiles/profiles.service';
import { ReviewRepliesService } from 'src/modules/testimonials/services/review-replies.service';
import { ReviewsService } from 'src/modules/testimonials/services/reviews.service';
import { SuccessStoriesService } from 'src/modules/testimonials/services/success-stories.service';

const BAD = 'you are a bitch';

/** Services without any dependency: the text must be refused before anything is read, saved or sent. */
const bare = (type: any): any => Object.create(type.prototype);

describe('offensive text is refused before anything is saved', () => {
  it.each<[string, () => Promise<unknown>]>([
    ['chat message', () => bare(ChatService).sendMessage('c', 'u', BAD)],
    ['interest message', () => bare(InterestsService).send('a', 'b', BAD)],
    ['profile About me', () => bare(ProfilesService).update('u', '', { aboutMe: BAD })],
    ['profile family details', () => bare(ProfilesService).update('u', '', { familyDetails: { familyPreferenceNote: BAD } })],
    ['name at registration', () => bare(AuthService).register({ firstName: 'Bitch', lastName: 'K' }, '')],
    ['review', () => bare(ReviewsService).create('u', { title: 'ok', reviewText: BAD })],
    ['edited review', () => bare(ReviewsService).update('u', 'r', { reviewText: BAD })],
    ['reply', () => bare(ReviewRepliesService).createReply('r', {}, { replyText: BAD })],
    ['success story', () => bare(SuccessStoriesService).create('u', { story: BAD })],
    ['match story', () => bare(MatchFixedService).createMatchFixed('u', { successStory: BAD })],
    ['article', () => bare(NestBlogService).createPost({ title: 'ok', content_html: `<p>${BAD}</p>` })],
    ['comment', () => bare(NestBlogService).addComment('p', { text: BAD })],
    ['question', () => bare(NestBlogService).saveUserQuestion({ question: BAD })],
    ['listing review', () => bare(DiscoveryReviewsService).create('p', 'u', { comment: BAD })],
  ])('%s', async (_, act) => {
    await expect((async () => act())()).rejects.toMatchObject({ response: { code: 'OFFENSIVE_TEXT' } });
  });
});
