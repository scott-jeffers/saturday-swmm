"""Make EPANET's symbolic factorization fast on big looped networks.

newlink() asked linked(i, j) for every candidate pair, and linked() walks i's
whole adjacency list, which grows with fill-in: quadratic, 12 s of a 13 s
steady solve on a 50,000-pipe grid. A hash set of the pairs already joined
answers in O(1). The same links are added in the same order, so the matrix,
its ordering and every result are byte-for-byte the same.
"""
import sys
p = sys.argv[1]; s = open(p).read()
helpers = '''
// A hash set of joined node pairs for factorize()/newlink().
static unsigned long long *PairSet = NULL;
static size_t PairCap = 0, PairCount = 0;
static unsigned long long pairkey(int i, int j)
{
    if (i > j) { int t = i; i = j; j = t; }
    return ((unsigned long long)(unsigned)i << 32) | (unsigned)j;
}
static size_t pairslot(unsigned long long k, size_t cap)
{
    k ^= k >> 33; k *= 0xff51afd7ed558ccdULL; k ^= k >> 33;
    return (size_t)k & (cap - 1);
}
static int pairadd(unsigned long long k);
static int pairgrow(void)
{
    size_t old = PairCap, i;
    unsigned long long *o = PairSet;
    PairCap = old ? old * 2 : 1 << 16;
    PairSet = (unsigned long long *)calloc(PairCap, sizeof(unsigned long long));
    if (PairSet == NULL) { PairSet = o; PairCap = old; return 0; }
    PairCount = 0;
    for (i = 0; i < old; i++) if (o[i]) pairadd(o[i]);
    free(o);
    return 1;
}
// Adds k; returns 1 if it was new, 0 if already there, -1 if out of memory.
static int pairadd(unsigned long long k)
{
    size_t h;
    if ((PairCount + 1) * 2 > PairCap && !pairgrow()) return -1;
    for (h = pairslot(k, PairCap); PairSet[h]; h = (h + 1) & (PairCap - 1))
        if (PairSet[h] == k) return 0;
    PairSet[h] = k;
    PairCount++;
    return 1;
}
static void pairfree(void)
{
    free(PairSet);
    PairSet = NULL;
    PairCap = PairCount = 0;
}
'''
edits = [
('''static int     linked(Network *, int, int);''',
 '''static int     linked(Network *, int, int);''' + helpers),
('''    int *degree = (int *)calloc(net->Nnodes + 1, sizeof(int));
    if (degree == NULL) return 101;
''',
 '''    int *degree = (int *)calloc(net->Nnodes + 1, sizeof(int));
    if (degree == NULL) return 101;
    pairfree();
    for (k = 1; k <= net->Nnodes; k++)
        for (alink = net->Adjlist[k]; alink != NULL; alink = alink->next)
            if (alink->node > 0 && pairadd(pairkey(k, alink->node)) < 0)
            {
                pairfree();
                free(degree);
                return 101;
            }
'''),
('''        degree[knode] = 0;                  // In-activate node
    }
    free(degree);
    return errcode;''',
 '''        degree[knode] = 0;                  // In-activate node
    }
    free(degree);
    pairfree();
    return errcode;'''),
('''            if (!linked(net, inode, jnode))      // inode not linked to jnode
            {''',
 '''            int added = pairadd(pairkey(inode, jnode));
            if (added < 0) return 0;
            if (added)                           // inode not linked to jnode
            {'''),
]
for o, n in edits:
    assert s.count(o) == 1, "smatrix.c changed upstream; update the patch: " + o[:60]
    s = s.replace(o, n)
open(p, "w").write(s)
