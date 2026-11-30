import { useInfiniteQuery } from '@tanstack/react-query'
import { queryKeys } from '../../shared/api/queryKeys'
import { listFailedCaptures } from './api'

export function useFailedCaptures() {
  return useInfiniteQuery({
    queryKey: queryKeys.failedCaptures,
    queryFn: ({ pageParam }) => listFailedCaptures(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    retry: false,
  })
}
