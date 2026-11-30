'use client';

import { createContext, useContext } from 'react';
import { OPEN_ACCESS, type Access, type ComponentKey } from '@/lib/access';

/** The signed-in person's access, loaded once by Shell from /api/me */
export const AccessContext = createContext<Access>(OPEN_ACCESS);
export const useAccess = () => useContext(AccessContext);
/** Show a part of a screen only when the person may see it (the API refuses it anyway) */
export const useCan = (c: ComponentKey) => useContext(AccessContext).components.includes(c);
