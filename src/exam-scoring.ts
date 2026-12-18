import { Kind, quotas, types } from './exam-model';

const roundOneMarks: Record<Kind, number> = {
    'MCQ-S': 1, TF: 1, 'MCQ-M': 2, Match: 3, Arrange: 4
};

export function marksFor(exam: string, type: Kind): number {
    return exam === 'main-quiz-r1' ? roundOneMarks[type] : 1;
}

export function maximumFor(exam: string): number {
    return types.reduce((total,type,i)=>total + quotas[i]*marksFor(exam,type),0);
}
