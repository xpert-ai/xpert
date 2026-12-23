import { defer, Observable, Subject, takeUntil, type Subscription } from 'rxjs'

/**
 * Invoke the source factory once per subscription inside the scope captured by the caller.
 * A shared source can emit from another execution, so each notification must re-enter that scope.
 */
export function scopedObservable<T>(run: <R>(work: () => R) => R, factory: () => Observable<T>): Observable<T> {
    return new Observable<T>((subscriber) => {
        const cancelled = new Subject<void>()
        let subscription: Subscription | undefined
        // take(1) can cancel during the first synchronous emission, before subscribe returns a handle.
        subscriber.add(() =>
            run(() => {
                cancelled.next()
                cancelled.complete()
                // Terminal notifications may already be in progress outside this scope.
                subscription?.unsubscribe()
            })
        )
        // Route synchronous factory failures through the same scoped error handler as source errors.
        subscription = run(() =>
            defer(factory)
                .pipe(takeUntil(cancelled))
                .subscribe({
                    next: (value) => run(() => subscriber.next(value)),
                    error: (error) => run(() => subscriber.error(error)),
                    complete: () => run(() => subscriber.complete())
                })
        )
    })
}
