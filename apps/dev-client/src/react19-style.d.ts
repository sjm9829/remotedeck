import 'react';

declare module 'react' {
  interface StyleHTMLAttributes<T> {
    href?: string;
    precedence?: string;
  }
}
