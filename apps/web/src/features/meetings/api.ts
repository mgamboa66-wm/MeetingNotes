import {
  meetingDetailsSchema,
  meetingListSchema,
  type MeetingDetails,
  type MeetingListResponse,
} from '../../shared/api/schemas'
import { requestJson, requestNoContent } from '../../shared/api/client'

function meetingPath(meetingId: string) {
  return `/meetings/${encodeURIComponent(meetingId)}`
}

export function listMeetings(cursor: string | null): Promise<MeetingListResponse> {
  const query = new URLSearchParams({ limit: '20' })
  if (cursor) query.set('cursor', cursor)
  return requestJson(`/meetings?${query.toString()}`, meetingListSchema)
}

export function getMeeting(meetingId: string): Promise<MeetingDetails> {
  return requestJson(meetingPath(meetingId), meetingDetailsSchema)
}

export function updateMeeting(meetingId: string, input: { title: string | null; summary: string }): Promise<MeetingDetails> {
  return requestJson(meetingPath(meetingId), meetingDetailsSchema, {
    method: 'PATCH',
    body: JSON.stringify(input),
  })
}

export function createActionItem(
  meetingId: string,
  input: { task: string; assignee: string | null; dueDateText: string | null },
): Promise<MeetingDetails> {
  return requestJson(`${meetingPath(meetingId)}/action-items`, meetingDetailsSchema, {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export function updateActionItem(
  meetingId: string,
  actionItemId: string,
  input: { task: string; assignee: string | null; dueDateText: string | null },
): Promise<MeetingDetails> {
  return requestJson(`${meetingPath(meetingId)}/action-items/${encodeURIComponent(actionItemId)}`, meetingDetailsSchema, {
    method: 'PATCH',
    body: JSON.stringify(input),
  })
}

export function deleteMeeting(meetingId: string) {
  return requestNoContent(meetingPath(meetingId), { method: 'DELETE' })
}
