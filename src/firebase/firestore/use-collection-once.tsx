'use client';

import { useState, useEffect } from 'react';
import {
  Query,
  getDocs,
  DocumentData,
  FirestoreError,
  QuerySnapshot,
  CollectionReference,
} from 'firebase/firestore';
import { errorEmitter } from '@/firebase/error-emitter';
import { FirestorePermissionError } from '@/firebase/errors';
import type { WithId, UseCollectionResult, InternalQuery } from './use-collection';

/**
 * Like useCollection, but fetches the collection/query ONCE (getDocs) instead
 * of opening a persistent real-time onSnapshot listener. Use this for
 * dashboards/stats pages where data doesn't need to push-update live — it
 * costs one read per mount instead of a streaming listener that re-fires (and
 * re-bills) on every write from any client, which otherwise burns through the
 * Firestore free-tier quota fast on pages with several such queries open at
 * once.
 *
 * Same memoization requirement as useCollection: pass a query created with
 * useMemoFirebase.
 */
export function useCollectionOnce<T = any>(
  memoizedTargetRefOrQuery: ((CollectionReference<DocumentData> | Query<DocumentData>) & { __memo?: boolean }) | null | undefined,
): UseCollectionResult<T> {
  type ResultItemType = WithId<T>;
  type StateDataType = ResultItemType[] | null;

  const [data, setData] = useState<StateDataType>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<FirestoreError | Error | null>(null);

  useEffect(() => {
    if (!memoizedTargetRefOrQuery) {
      setData(null);
      setIsLoading(false);
      setError(null);
      return;
    }

    if (memoizedTargetRefOrQuery && !memoizedTargetRefOrQuery.__memo) {
      const errorMessage = 'useCollectionOnce received a query or reference that was not created with useMemoFirebase. This can cause infinite loops and performance issues.';
      console.error(errorMessage, memoizedTargetRefOrQuery);
      setError(new Error(errorMessage));
      return;
    }

    let cancelled = false;
    setIsLoading(true);
    setError(null);

    getDocs(memoizedTargetRefOrQuery)
      .then((snapshot: QuerySnapshot<DocumentData>) => {
        if (cancelled) return;
        const results: ResultItemType[] = [];
        for (const doc of snapshot.docs) {
          results.push({ ...(doc.data() as T), id: doc.id });
        }
        setData(results);
        setError(null);
        setIsLoading(false);
      })
      .catch((error: FirestoreError) => {
        if (cancelled) return;
        console.error(`Firestore error in collection fetch [${memoizedTargetRefOrQuery.type}]:`, error);

        const path: string =
          memoizedTargetRefOrQuery.type === 'collection'
            ? (memoizedTargetRefOrQuery as CollectionReference).path
            : (memoizedTargetRefOrQuery as unknown as InternalQuery)._query.path.canonicalString()

        if (error.code === 'permission-denied') {
          const contextualError = new FirestorePermissionError({
            operation: 'list',
            path,
          });
          setError(contextualError);
          errorEmitter.emit('permission-error', contextualError);
        } else {
          setError(error);
        }

        setData(null);
        setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [memoizedTargetRefOrQuery]);

  return { data, isLoading, error };
}
