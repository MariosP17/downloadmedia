"use client"

import Link from "next/link";

interface LinkWrapperProps {
    href?: string;
    className?: string;
    onClick?: (e: React.MouseEvent<HTMLAnchorElement>) => void;
    onMouseDown?: (e: React.MouseEvent<HTMLAnchorElement>) => void;
    passHref?: boolean;
    children: React.ReactNode;
}

export default function LinkWrapper({ href, className, onClick, onMouseDown, passHref, children }: LinkWrapperProps) {

    if (href && href.trim() !== "") {
        return (
            <Link href={href} className={className} onClick={onClick} onMouseDown={onMouseDown} passHref={passHref}>
                {children}
            </Link>
        );
    } else {
        return (
            <>{children}</>
        );
    }
}